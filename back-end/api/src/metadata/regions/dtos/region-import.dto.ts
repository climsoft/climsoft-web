import { IsEnum, IsIn, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { RegionTypeEnum } from '../enums/region-types.enum';

/**
 * What to do with features in the file that share a name:
 * - qualify: keep them as separate regions, adding `parentField` to their names,
 *   e.g. "Township (Kisumu Central)". Any still sharing a name are merged.
 * - merge: one region from all their shapes.
 * - keep_first: the first one only.
 */
export type DuplicateNamesAction = 'qualify' | 'merge' | 'keep_first';
export type ExistingRegionsAction = 'replace' | 'skip';

/** The choices a user makes on the import preview. Sent to analyse and to commit. */
export class RegionImportOptionsDto {
    @IsEnum(RegionTypeEnum, { message: 'region type must be a valid RegionTypeEnum value' })
    regionType: RegionTypeEnum;

    @IsString()
    nameField: string;

    @IsOptional()
    @IsString()
    descriptionField?: string | null;

    @IsIn(['qualify', 'merge', 'keep_first'])
    duplicateNames: DuplicateNamesAction;

    /** For duplicateNames 'qualify': the field added to tell same-named regions apart. */
    @IsOptional()
    @IsString()
    parentField?: string | null;

    /** What to do with regions of this type that already exist under the same name. */
    @IsIn(['replace', 'skip'])
    existingRegions: ExistingRegionsAction;

    /** ST_SimplifyPreserveTopology tolerance in degrees. 0 keeps every vertex. */
    @IsNumber()
    @Min(0)
    @Max(0.1)
    simplifyTolerance: number;
}

export interface RegionImportFieldDto {
    name: string;
    /** A few distinct non-empty values, to help the user recognise the field. */
    samples: string[];
}

export interface RegionImportPreviewDto {
    operationId: string;
    fileName: string;
    format: 'geojson' | 'shapefile';
    /** Shapefiles in an uploaded .zip; more than one for e.g. a GADM download. Empty for GeoJSON. */
    layers: string[];
    /** The layer this preview is of. Pick another with the layer endpoint. */
    layer: string | null;
    crs: string;
    featureCount: number;
    skipped: { index: number; reason: string }[];
    warnings: string[];
    fields: RegionImportFieldDto[];
    suggestedNameField: string | null;
    /** For a GADM file, the next level up (NAME_<n-1>, or COUNTRY), to tell same-named regions apart. */
    suggestedParentField: string | null;
    /**
     * Simplified copy of the file's shapes, only for drawing the preview map.
     * Each feature's `properties.i` is its index in the file.
     */
    map: { type: 'FeatureCollection'; features: any[] };
}

export class RegionImportLayerDto {
    @IsString()
    layer: string;
}

export type RegionImportRowStatus = 'new' | 'existing' | 'invalid';

export interface RegionImportRowDto {
    /** Indexes of the file's features that make up this region. More than one when duplicates are merged. */
    featureIndexes: number[];
    name: string | null;
    description: string | null;
    status: RegionImportRowStatus;
    /** Why the row is invalid, or a note such as how many features were merged or ignored. */
    note: string | null;
}

export interface RegionImportAnalysisDto {
    rows: RegionImportRowDto[];
    /** Features whose name is used by another feature in the file, before any qualifying or merging. */
    duplicateNameCount: number;
    newCount: number;
    existingCount: number;
    invalidCount: number;
}

export interface RegionBoundaryDto {
    /** MultiPolygon coordinates. */
    boundary: number[][][][];
    /** Centroid. */
    longitude: number;
    latitude: number;
}

export interface RegionImportResultDto {
    created: number;
    updated: number;
    skipped: number;
    failed: { name: string | null; reason: string }[];
}
