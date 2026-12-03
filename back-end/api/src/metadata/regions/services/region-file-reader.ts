import { BadRequestException } from '@nestjs/common';
import AdmZip from 'adm-zip';
import proj4 from 'proj4';
import * as shapefile from 'shapefile';
import path from 'node:path';

/** A GeoJSON feature after reading: polygonal, in WGS84 longitude/latitude. */
export interface RegionFeature {
    properties: Record<string, unknown>;
    geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: any };
}

export interface RegionFileReadResult {
    format: 'geojson' | 'shapefile';
    /** Shapefiles and GeoJSON files in an uploaded .zip, by path. Empty when a plain GeoJSON file was uploaded. */
    layers: string[];
    /** The layer that was read; null for GeoJSON. */
    layer: string | null;
    /** Human-readable description of the source coordinate system. */
    crs: string;
    features: RegionFeature[];
    /** Features left out before any user choice, e.g. points or empty geometries. */
    skipped: { index: number; reason: string }[];
    warnings: string[];
}

/**
 * Resolves an EPSG code to a proj4 definition string. The caller backs this
 * with PostGIS's `spatial_ref_sys`, so any CRS PostGIS knows is supported
 * without bundling a projection database here.
 */
export type EpsgResolver = (code: number) => Promise<string | null>;

const WGS84 = 'EPSG:4326';

/**
 * Reads an uploaded region file (GeoJSON, or a zipped shapefile) into
 * polygonal GeoJSON features in WGS84.
 *
 * Everything that is about the file's *format* lives here. Geometry repair,
 * simplification and saving are left to PostGIS in `RegionImportService`.
 */
export class RegionFileReader {

    /**
     * @param layer For a .zip holding several shapefiles or GeoJSON files (a
     * GADM download has one per level), which one to read. Defaults to the first.
     */
    public static async read(fileName: string, buffer: Buffer, resolveEpsg: EpsgResolver, layer?: string | null): Promise<RegionFileReadResult> {
        // Detect by content, not by extension or MIME type: browsers report
        // `.geojson` and `.zip` inconsistently.
        if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
            return RegionFileReader.readZip(buffer, layer ?? null, resolveEpsg);
        }

        if (fileName.toLowerCase().endsWith('.shp')) {
            throw new BadRequestException('A shapefile is several files (.shp, .dbf, .prj, ...). Put them in one .zip and upload that.');
        }

        return RegionFileReader.readGeoJson(buffer, resolveEpsg);
    }

    // ── GeoJSON ─────────────────────────────────────────────────────────

    private static async readGeoJson(buffer: Buffer, resolveEpsg: EpsgResolver): Promise<RegionFileReadResult> {
        let json: any;
        try {
            // Strip a UTF-8 BOM, which JSON.parse rejects.
            json = JSON.parse(buffer.toString('utf-8').replace(/^\uFEFF/, ''));
        } catch {
            throw new BadRequestException('The file is neither valid JSON nor a .zip file.');
        }

        let rawFeatures: any[];
        if (json?.type === 'FeatureCollection' && Array.isArray(json.features)) {
            rawFeatures = json.features;
        } else if (json?.type === 'Feature') {
            rawFeatures = [json];
        } else if (json?.type === 'Polygon' || json?.type === 'MultiPolygon') {
            rawFeatures = [{ type: 'Feature', properties: {}, geometry: json }];
        } else {
            throw new BadRequestException('The JSON is not GeoJSON. Expected a FeatureCollection, Feature or (Multi)Polygon.');
        }

        // RFC 7946 GeoJSON is always WGS84. The `crs` member is from the
        // older 2008 spec, but QGIS and ogr2ogr still write it for projected data.
        const warnings: string[] = [];
        let crs = 'WGS 84 (EPSG:4326)';
        let projection: proj4.Converter | null = null;
        const crsName: unknown = json.crs?.properties?.name;
        if (typeof crsName === 'string' && !/CRS84$/i.test(crsName)) {
            const match = /EPSG:{1,2}(\d+)$/i.exec(crsName);
            if (!match) {
                throw new BadRequestException(`Unsupported coordinate system "${crsName}". Re-export the file in WGS 84 (EPSG:4326).`);
            }
            const code = Number(match[1]);
            if (code !== 4326) {
                const definition = await resolveEpsg(code);
                if (!definition) {
                    throw new BadRequestException(`Unknown coordinate system EPSG:${code}. Re-export the file in WGS 84 (EPSG:4326).`);
                }
                projection = proj4(definition, WGS84);
                crs = `EPSG:${code}, converted to WGS 84`;
            }
        }

        return RegionFileReader.collect('geojson', [], null, crs, rawFeatures, projection, warnings);
    }

    // ── Zip ─────────────────────────────────────────────────────────────

    private static async readZip(buffer: Buffer, layer: string | null, resolveEpsg: EpsgResolver): Promise<RegionFileReadResult> {
        let zip: AdmZip;
        try {
            zip = new AdmZip(buffer);
        } catch {
            throw new BadRequestException('The .zip file could not be opened.');
        }

        // Entries are read into memory, never extracted to disk, so a crafted
        // entry name cannot write outside the operation directory.
        const entries = zip.getEntries().filter(entry =>
            !entry.isDirectory && !entry.entryName.startsWith('__MACOSX/') && !path.posix.basename(entry.entryName).startsWith('._'));

        const layerEntries = entries
            .filter(entry => /\.(shp|json|geojson)$/i.test(entry.entryName))
            .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }));
        if (layerEntries.length === 0) {
            throw new BadRequestException('The .zip file contains no shapefile (.shp) or GeoJSON file.');
        }

        const layers = layerEntries.map(entry => entry.entryName);
        const layerIndex = layer === null ? 0 : layers.indexOf(layer);
        if (layerIndex === -1) {
            throw new BadRequestException(`The .zip file has no "${layer}".`);
        }

        const chosen = layerEntries[layerIndex];
        const result = chosen.entryName.toLowerCase().endsWith('.shp')
            ? await RegionFileReader.readShapefile(entries, chosen)
            : await RegionFileReader.readGeoJson(chosen.getData(), resolveEpsg);
        return { ...result, layers, layer: chosen.entryName };
    }

    // ── Shapefile ───────────────────────────────────────────────────────

    private static async readShapefile(entries: AdmZip.IZipEntry[], shpEntry: AdmZip.IZipEntry): Promise<RegionFileReadResult> {
        // The other components share the .shp's path and base name.
        const stem = shpEntry.entryName.slice(0, -4).toLowerCase();
        const sibling = (extension: string): Buffer | null => {
            const found = entries.find(entry => entry.entryName.toLowerCase() === `${stem}.${extension}`);
            return found ? found.getData() : null;
        };

        const shp = shpEntry.getData();
        const dbf = sibling('dbf');
        const prj = sibling('prj')?.toString('utf-8').trim() || null;
        const cpg = sibling('cpg')?.toString('utf-8').trim() || null;

        if (!dbf) {
            throw new BadRequestException('The shapefile has no .dbf file, so its regions would have no names. Include the .dbf in the .zip.');
        }

        const warnings: string[] = [];

        // Text encoding of the .dbf attributes.
        let encoding: string;
        let collection: any;
        if (cpg) {
            encoding = RegionFileReader.cpgToEncoding(cpg);
            collection = await RegionFileReader.parseShapefile(shp, dbf, encoding);
        } else {
            // Without a .cpg the spec says "system code page", which nobody
            // can know. UTF-8 is by far the most common today; if the text does
            // not decode as UTF-8, fall back to Windows-1252.
            encoding = 'utf-8';
            collection = await RegionFileReader.parseShapefile(shp, dbf, encoding);
            if (RegionFileReader.hasReplacementCharacters(collection)) {
                encoding = 'windows-1252';
                collection = await RegionFileReader.parseShapefile(shp, dbf, encoding);
            }
            warnings.push(`The shapefile has no .cpg file; its text was read as ${encoding.toUpperCase()}. Check the names below for garbled characters.`);
        }

        let crs: string;
        let projection: proj4.Converter | null = null;
        if (prj) {
            try {
                projection = proj4(prj, WGS84);
            } catch {
                throw new BadRequestException('The shapefile\'s .prj file describes a coordinate system that could not be read. Re-export it in WGS 84 (EPSG:4326).');
            }
            crs = RegionFileReader.describeWkt(prj);
            if (RegionFileReader.isWgs84Wkt(prj)) {
                projection = null;
            } else {
                crs = `${crs}, converted to WGS 84`;
            }
        } else {
            // Checked by the coordinate range test in collect().
            crs = 'Not specified (no .prj file); assumed WGS 84';
            warnings.push('The shapefile has no .prj file, so its coordinates were assumed to be WGS 84 longitude/latitude.');
        }

        return RegionFileReader.collect('shapefile', [], null, crs, collection.features, projection, warnings);
    }

    private static async parseShapefile(shp: Buffer, dbf: Buffer, encoding: string): Promise<any> {
        try {
            return await shapefile.read(RegionFileReader.toArrayBuffer(shp), RegionFileReader.toArrayBuffer(dbf), { encoding });
        } catch (error) {
            throw new BadRequestException(`The shapefile could not be read: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private static toArrayBuffer(buffer: Buffer): ArrayBuffer {
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
    }

    /** Maps a .cpg code page label to a WHATWG encoding label. */
    private static cpgToEncoding(cpg: string): string {
        const label = cpg.replace(/^ANSI\s*/i, '').trim();
        let candidate: string;
        if (/^utf-?8$/i.test(label)) {
            candidate = 'utf-8';
        } else if (/^\d+$/.test(label)) {
            candidate = label === '65001' ? 'utf-8' : `windows-${label}`;
        } else if (/^8859_?(\d+)$/i.test(label)) {
            candidate = `iso-8859-${/(\d+)$/.exec(label)![1]}`;
        } else {
            candidate = label.toLowerCase();
        }

        try {
            new TextDecoder(candidate);
            return candidate;
        } catch {
            return 'utf-8';
        }
    }

    private static hasReplacementCharacters(collection: any): boolean {
        return collection.features.some((feature: any) =>
            Object.values(feature.properties ?? {}).some(value => typeof value === 'string' && value.includes('�')));
    }

    private static isWgs84Wkt(wkt: string): boolean {
        return !/^\s*PROJCS|^\s*PROJCRS/i.test(wkt) && /WGS[\s_]*(19)?84/i.test(wkt);
    }

    private static describeWkt(wkt: string): string {
        const match = /^\s*\w+\[\s*"([^"]+)"/.exec(wkt);
        return match ? match[1].replace(/_/g, ' ') : 'Custom coordinate system';
    }

    // ── Common ──────────────────────────────────────────────────────────

    private static collect(
        format: RegionFileReadResult['format'],
        layers: string[],
        layer: string | null,
        crs: string,
        rawFeatures: any[],
        projection: proj4.Converter | null,
        warnings: string[],
    ): RegionFileReadResult {
        const features: RegionFeature[] = [];
        const skipped: RegionFileReadResult['skipped'] = [];

        rawFeatures.forEach((raw, index) => {
            const geometry = raw?.geometry;
            if (!geometry || !Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
                skipped.push({ index, reason: 'No geometry' });
                return;
            }
            if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
                skipped.push({ index, reason: `${geometry.type} is not an area` });
                return;
            }

            const coordinates = projection
                ? RegionFileReader.reproject(geometry.coordinates, projection)
                : geometry.coordinates;

            features.push({
                properties: raw.properties && typeof raw.properties === 'object' ? raw.properties : {},
                geometry: { type: geometry.type, coordinates },
            });
        });

        if (features.length === 0) {
            throw new BadRequestException('The file contains no polygons or multipolygons to import as regions.');
        }

        // Projected coordinates read as if they were degrees are the usual way a
        // missing or wrong CRS shows up, and saving them would produce regions
        // nowhere near the stations. Catch it here rather than store garbage.
        if (!RegionFileReader.allWithinLongitudeLatitude(features)) {
            throw new BadRequestException(
                'The coordinates are not longitude/latitude, and the file does not say which coordinate system they are in. ' +
                'Include the .prj file, or re-export the file in WGS 84 (EPSG:4326).');
        }

        return { format, layers, layer, crs, features, skipped, warnings };
    }

    private static reproject(coordinates: any, projection: proj4.Converter): any {
        if (typeof coordinates[0] === 'number') {
            return projection.forward([coordinates[0], coordinates[1]]);
        }
        return coordinates.map((child: any) => RegionFileReader.reproject(child, projection));
    }

    private static allWithinLongitudeLatitude(features: RegionFeature[]): boolean {
        const check = (coordinates: any): boolean => {
            if (typeof coordinates[0] === 'number') {
                const [x, y] = coordinates;
                return Number.isFinite(x) && Number.isFinite(y) && x >= -180 && x <= 180 && y >= -90 && y <= 90;
            }
            return coordinates.every(check);
        };
        return features.every(feature => check(feature.geometry.coordinates));
    }

    /**
     * For a GADM name field NAME_<n>, the level above it: NAME_<n-1>, or
     * COUNTRY for level 1. Null for anything else.
     */
    public static suggestParentField(fields: string[], nameField: string | null): string | null {
        const match = nameField ? /^NAME_(\d+)$/.exec(nameField) : null;
        if (!match) return null;
        const level = Number(match[1]);
        const parent = level > 1 ? `NAME_${level - 1}` : 'COUNTRY';
        return fields.includes(parent) ? parent : null;
    }

    /**
     * Suggests the property holding a region's name.
     *
     * For GADM files that is the feature's own (deepest) level: NAME_<n> with
     * the highest n, or COUNTRY for a level 0 file, which has no NAME_<n>.
     * Otherwise the first property called something like "name".
     */
    public static suggestNameField(fields: string[]): string | null {
        let deepestLevel = -1;
        let gadmField: string | null = null;
        for (const field of fields) {
            const match = /^NAME_(\d+)$/.exec(field);
            if (match && Number(match[1]) > deepestLevel) {
                deepestLevel = Number(match[1]);
                gadmField = field;
            }
        }
        if (gadmField) return gadmField;
        if (fields.includes('COUNTRY')) return 'COUNTRY';

        return fields.find(field => /^name$/i.test(field))
            ?? fields.find(field => /^name/i.test(field) || /name$/i.test(field))
            ?? fields.find(field => /name/i.test(field))
            ?? null;
    }
}
