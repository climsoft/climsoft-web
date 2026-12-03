// Minimal typing for the part of the `shapefile` package used by RegionFileReader.
// The package ships no types of its own.
declare module 'shapefile' {
    type Source = string | ArrayBuffer | Uint8Array | NodeJS.ReadableStream;

    export function read(
        shp: Source,
        dbf?: Source,
        options?: { encoding?: string },
    ): Promise<{ type: 'FeatureCollection'; bbox?: number[]; features: any[] }>;
}
