import { RegionTypeEnum } from "./region-types.enum";

// Mirrors back-end/api/src/metadata/regions/dtos/region-import.dto.ts

/**
 * What to do with features in the file that share a name:
 * qualify (add `parentField` to their names), merge (one region), keep_first.
 */
export type DuplicateNamesAction = 'qualify' | 'merge' | 'keep_first';
export type ExistingRegionsAction = 'replace' | 'skip';

export interface RegionImportOptionsModel {
    regionType: RegionTypeEnum;
    nameField: string;
    descriptionField: string | null;
    duplicateNames: DuplicateNamesAction;
    parentField: string | null;
    existingRegions: ExistingRegionsAction;
    /** Simplification tolerance in degrees. 0 keeps every vertex. */
    simplifyTolerance: number;
}

export interface RegionImportFieldModel {
    name: string;
    samples: string[];
}

export interface RegionImportPreviewModel {
    operationId: string;
    fileName: string;
    format: 'geojson' | 'shapefile';
    /** Shapefiles and GeoJSON files in an uploaded .zip. Empty for a plain GeoJSON upload. */
    layers: string[];
    layer: string | null;
    crs: string;
    featureCount: number;
    skipped: { index: number; reason: string }[];
    warnings: string[];
    fields: RegionImportFieldModel[];
    suggestedNameField: string | null;
    suggestedParentField: string | null;
    /** Simplified shapes for the preview map. `properties.i` is the feature's index in the file. */
    map: { type: 'FeatureCollection'; features: any[] };
}

export type RegionImportRowStatus = 'new' | 'existing' | 'invalid';

export interface RegionImportRowModel {
    featureIndexes: number[];
    name: string | null;
    description: string | null;
    status: RegionImportRowStatus;
    note: string | null;
}

export interface RegionImportAnalysisModel {
    rows: RegionImportRowModel[];
    duplicateNameCount: number;
    newCount: number;
    existingCount: number;
    invalidCount: number;
}

export interface RegionImportResultModel {
    created: number;
    updated: number;
    skipped: number;
    failed: { name: string | null; reason: string }[];
}
