import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FileIOService } from 'src/shared/services/file-io.service';
import { RegionsService } from './regions.service';
import { RegionFeature, RegionFileReader } from './region-file-reader';
import { RegionGeometryUtils } from './region-geometry.utils';
import {
    RegionImportAnalysisDto,
    RegionImportFieldDto,
    RegionImportOptionsDto,
    RegionImportPreviewDto,
    RegionImportResultDto,
    RegionImportRowDto,
    RegionBoundaryDto,
} from '../dtos/region-import.dto';

/** What the preview step leaves in the operation directory for the commit step. */
interface StoredImport {
    fileName: string;
    features: RegionFeature[];
}

const STORED_FILE_NAME = 'regions.json';
const UPLOAD_FILE_NAME = 'upload';

/**
 * Two-step region import: `preview` reads the uploaded file and keeps it in an
 * operation directory, `commit` saves it with the options the user chose.
 * The full-detail geometry never goes back to the browser; the preview sends a
 * simplified copy for the map only.
 */
@Injectable()
export class RegionImportService {
    private readonly logger = new Logger(RegionImportService.name);

    constructor(
        private dataSource: DataSource,
        private fileIOService: FileIOService,
        private regionsService: RegionsService,
    ) { }

    // ── Preview ─────────────────────────────────────────────────────────

    public async preview(file: Express.Multer.File): Promise<RegionImportPreviewDto> {
        const op = await this.fileIOService.createOperation();
        try {
            // Keep the upload as it came, so another layer of a multi-shapefile
            // .zip can be read without uploading it again.
            await fs.promises.writeFile(path.posix.join(op.inputDir, UPLOAD_FILE_NAME), file.buffer);
            return await this.readAndStore(op.operationId, file.originalname, file.buffer, null);
        } catch (error) {
            await this.fileIOService.deleteOperation(op.operationId);
            throw error;
        }
    }

    /** Re-reads the upload with another of the shapefiles in its .zip. */
    public async selectLayer(operationId: string, layer: string): Promise<RegionImportPreviewDto> {
        const stored = await this.loadStored(operationId);
        const op = this.fileIOService.getOperationContext(operationId as crypto.UUID);
        const buffer = await fs.promises.readFile(path.posix.join(op.inputDir, UPLOAD_FILE_NAME));
        return this.readAndStore(operationId, stored.fileName, buffer, layer);
    }

    private async readAndStore(operationId: string, fileName: string, buffer: Buffer, layer: string | null): Promise<RegionImportPreviewDto> {
        const read = await RegionFileReader.read(fileName, buffer, code => this.resolveEpsg(code), layer);

        const op = this.fileIOService.getOperationContext(operationId as crypto.UUID);
        const stored: StoredImport = { fileName, features: read.features };
        await fs.promises.writeFile(path.posix.join(op.intermediateDir, STORED_FILE_NAME), JSON.stringify(stored));

        const fields = RegionImportService.collectFields(read.features);
        const fieldNames = fields.map(field => field.name);
        const suggestedNameField = RegionFileReader.suggestNameField(fieldNames);

        return {
            operationId,
            fileName,
            format: read.format,
            layers: read.layers,
            layer: read.layer,
            crs: read.crs,
            featureCount: read.features.length,
            skipped: read.skipped,
            warnings: read.warnings,
            fields,
            suggestedNameField,
            suggestedParentField: RegionFileReader.suggestParentField(fieldNames, suggestedNameField),
            map: RegionImportService.buildPreviewMap(read.features),
        };
    }

    private async resolveEpsg(code: number): Promise<string | null> {
        const rows: { proj4text: string | null }[] = await this.dataSource.query(
            `SELECT proj4text FROM spatial_ref_sys WHERE auth_name = 'EPSG' AND auth_srid = $1`, [code]);
        const definition = rows[0]?.proj4text?.trim();
        return definition ? definition : null;
    }

    private static collectFields(features: RegionFeature[]): RegionImportFieldDto[] {
        const samples = new Map<string, Set<string>>();
        for (const feature of features) {
            for (const [key, value] of Object.entries(feature.properties)) {
                let set = samples.get(key);
                if (!set) {
                    set = new Set<string>();
                    samples.set(key, set);
                }
                const text = RegionImportService.toText(value);
                if (text && set.size < 3) set.add(text);
            }
        }
        return [...samples.entries()].map(([name, set]) => ({ name, samples: [...set] }));
    }

    /** Simplifies every shape enough to draw the whole file on one map. */
    private static buildPreviewMap(features: RegionFeature[]): RegionImportPreviewDto['map'] {
        // Tolerance relative to the file's extent: about 1/2000 of its width or
        // height, which is below what a preview map can show.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const feature of features) {
            for (const polygon of RegionGeometryUtils.toPolygons(feature.geometry)) {
                for (const [x, y] of polygon[0]) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        const tolerance = Math.max(maxX - minX, maxY - minY) / 2000;

        const mapFeatures: any[] = [];
        features.forEach((feature, index) => {
            const geometry = RegionGeometryUtils.simplifyForPreview(feature.geometry, tolerance);
            if (geometry) mapFeatures.push({ type: 'Feature', properties: { i: index }, geometry });
        });
        return { type: 'FeatureCollection', features: mapFeatures };
    }

    // ── Analyse ─────────────────────────────────────────────────────────

    /** Works out the regions the chosen options would produce, without saving anything. */
    public async analyse(operationId: string, options: RegionImportOptionsDto): Promise<RegionImportAnalysisDto> {
        const stored = await this.loadStored(operationId);
        return this.buildRows(stored.features, options);
    }

    private buildRows(features: RegionFeature[], options: RegionImportOptionsDto): RegionImportAnalysisDto {
        const existingNames = new Set(this.regionsService.find({ regionType: options.regionType }).map(region => region.name));
        const parentField = options.duplicateNames === 'qualify' ? options.parentField : null;
        if (options.duplicateNames === 'qualify' && !parentField) {
            throw new BadRequestException('Choose the field to tell same-named regions apart.');
        }

        const names = features.map(feature => RegionImportService.toText(feature.properties[options.nameField]));

        // With 'qualify', only names used more than once get the parent added,
        // so the rest keep their plain name.
        const nameCounts = new Map<string, number>();
        for (const name of names) {
            if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
        }

        const rows: RegionImportRowDto[] = [];
        const rowByName = new Map<string, RegionImportRowDto>();

        features.forEach((feature, index) => {
            let name = names[index];
            const description = options.descriptionField
                ? RegionImportService.toText(feature.properties[options.descriptionField])
                : null;

            if (!name) {
                rows.push({ featureIndexes: [index], name: null, description, status: 'invalid', note: `No value in "${options.nameField}"` });
                return;
            }

            let qualified = false;
            if (parentField && nameCounts.get(name)! > 1) {
                const parent = RegionImportService.toText(feature.properties[parentField]);
                if (parent) {
                    name = `${name} (${parent})`;
                    qualified = true;
                }
            }

            // Same name (after any qualifying): one region. keep_first keeps
            // the extra indexes too, so the map can show which shapes are ignored.
            const sameName = rowByName.get(name);
            if (sameName) {
                sameName.featureIndexes.push(index);
                sameName.note = options.duplicateNames === 'keep_first'
                    ? `${sameName.featureIndexes.length - 1} more shape(s) with this name ignored`
                    : `${sameName.featureIndexes.length} shapes merged`;
                return;
            }

            const row: RegionImportRowDto = {
                featureIndexes: [index],
                name,
                description,
                status: existingNames.has(name) ? 'existing' : 'new',
                note: qualified ? `"${parentField}" added to tell it apart` : null,
            };
            rows.push(row);
            rowByName.set(name, row);
        });

        let duplicateNameCount = 0;
        for (const count of nameCounts.values()) {
            if (count > 1) duplicateNameCount += count;
        }

        return {
            rows,
            duplicateNameCount,
            newCount: rows.filter(row => row.status === 'new').length,
            existingCount: rows.filter(row => row.status === 'existing').length,
            invalidCount: rows.filter(row => row.status === 'invalid').length,
        };
    }

    // ── Commit ──────────────────────────────────────────────────────────

    public async commit(operationId: string, options: RegionImportOptionsDto, userId: number): Promise<RegionImportResultDto> {
        const stored = await this.loadStored(operationId);
        const analysis = this.buildRows(stored.features, options);

        const result: RegionImportResultDto = { created: 0, updated: 0, skipped: 0, failed: [] };

        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        try {
            for (const row of analysis.rows) {
                if (row.status === 'invalid') {
                    result.failed.push({ name: row.name, reason: row.note ?? 'Invalid' });
                    continue;
                }
                if (row.status === 'existing' && options.existingRegions === 'skip') {
                    result.skipped++;
                    continue;
                }

                const indexes = options.duplicateNames === 'keep_first' ? [row.featureIndexes[0]] : row.featureIndexes;
                const wkb = RegionGeometryUtils.toMultiPolygonWkb(
                    indexes.flatMap(index => RegionGeometryUtils.toPolygons(stored.features[index].geometry)));

                // A savepoint per region, so one bad shape is reported and
                // rolled back on its own instead of aborting the whole import.
                await queryRunner.query('SAVEPOINT region_import_row');
                try {
                    const saved: { inserted: boolean }[] = await queryRunner.query(
                        `WITH src AS (
                             SELECT ST_MakeValid(ST_GeomFromWKB($5, 4326)) AS g
                         ), dissolved AS (
                             SELECT CASE WHEN $7::boolean THEN ST_UnaryUnion(g) ELSE g END AS g FROM src
                         ), simplified AS (
                             SELECT CASE WHEN $6::float8 > 0
                                         THEN ST_MakeValid(ST_SimplifyPreserveTopology(g, $6::float8))
                                         ELSE g END AS g
                             FROM dissolved
                         ), polygons AS (
                             SELECT ST_Multi(ST_CollectionExtract(g, 3)) AS g FROM simplified
                         )
                         INSERT INTO regions (name, description, region_type, boundary, entry_user_id)
                         SELECT $1, $2, $3::regions_region_type_enum, g, $4 FROM polygons
                         WHERE NOT ST_IsEmpty(g)
                         ON CONFLICT (name, region_type) DO UPDATE
                             SET description = EXCLUDED.description,
                                 boundary = EXCLUDED.boundary,
                                 entry_user_id = EXCLUDED.entry_user_id
                         RETURNING (xmax = 0) AS inserted`,
                        [row.name, row.description, options.regionType, userId, wkb, options.simplifyTolerance, indexes.length > 1],
                    );
                    await queryRunner.query('RELEASE SAVEPOINT region_import_row');

                    if (saved.length === 0) {
                        result.failed.push({ name: row.name, reason: 'No area left after repairing the geometry' });
                    } else if (saved[0].inserted) {
                        result.created++;
                    } else {
                        result.updated++;
                    }
                } catch (error) {
                    await queryRunner.query('ROLLBACK TO SAVEPOINT region_import_row');
                    result.failed.push({ name: row.name, reason: error instanceof Error ? error.message : String(error) });
                }
            }

            await queryRunner.commitTransaction();
        } catch (error) {
            await queryRunner.rollbackTransaction();
            throw error;
        } finally {
            await queryRunner.release();
        }

        if (result.created > 0 || result.updated > 0) {
            await this.regionsService.invalidateCache();
        }
        await this.fileIOService.deleteOperation(operationId);

        this.logger.log(`Regions import (${options.regionType}) from ${stored.fileName}: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped, ${result.failed.length} failed`);
        return result;
    }

    // ── Climsoft boundary ───────────────────────────────────────────────

    /**
     * Reads a file the same way as an import, but merges every shape into one
     * boundary, for the Climsoft boundary general setting. Nothing is saved.
     * A multi-layer .zip uses its first layer, which for GADM is the country.
     */
    public async readBoundary(file: Express.Multer.File): Promise<RegionBoundaryDto> {
        const read = await RegionFileReader.read(file.originalname, file.buffer, code => this.resolveEpsg(code));
        const wkb = RegionGeometryUtils.toMultiPolygonWkb(
            read.features.flatMap(feature => RegionGeometryUtils.toPolygons(feature.geometry)));

        // Simplified to about 100 m: the boundary only frames the map.
        const rows: { geojson: string | null; longitude: number | null; latitude: number | null }[] = await this.dataSource.query(
            `WITH merged AS (
                 SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(
                            ST_SimplifyPreserveTopology(ST_UnaryUnion(ST_MakeValid(ST_GeomFromWKB($1, 4326))), 0.001)), 3)) AS g
             )
             SELECT ST_AsGeoJSON(g, 5) AS geojson, ST_X(ST_Centroid(g)) AS longitude, ST_Y(ST_Centroid(g)) AS latitude
             FROM merged WHERE NOT ST_IsEmpty(g)`,
            [wkb],
        );
        const row = rows[0];
        if (!row?.geojson || row.longitude === null || row.latitude === null) {
            throw new BadRequestException('No area left after repairing the file\'s shapes.');
        }
        return { boundary: JSON.parse(row.geojson).coordinates, longitude: row.longitude, latitude: row.latitude };
    }

    // ── Cancel / shared ─────────────────────────────────────────────────

    public async cancel(operationId: string): Promise<void> {
        await this.fileIOService.deleteOperation(operationId);
    }

    private async loadStored(operationId: string): Promise<StoredImport> {
        const op = this.fileIOService.getOperationContext(operationId as crypto.UUID);
        try {
            return JSON.parse(await fs.promises.readFile(path.posix.join(op.intermediateDir, STORED_FILE_NAME), 'utf-8'));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                throw new NotFoundException('This import has expired or was already completed. Upload the file again.');
            }
            throw new BadRequestException('The uploaded file could not be read back. Upload it again.');
        }
    }

    private static toText(value: unknown): string | null {
        if (value === null || value === undefined) return null;
        const text = String(value).trim();
        return text === '' ? null : text;
    }
}
