/**
 * Plain-coordinate helpers for the region import. These run in Node because
 * PostGIS's GeoJSON parser is the slow part of the pipeline: for a GADM level 3
 * file (1,442 shapes, 1.6M vertices, 66MB of GeoJSON) ST_GeomFromGeoJSON alone
 * takes about 5 seconds.
 */

type Position = number[];
type Ring = Position[];
type PolygonCoordinates = Ring[];

export interface PolygonalGeometry {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: any;
}

export class RegionGeometryUtils {

    public static toPolygons(geometry: PolygonalGeometry): PolygonCoordinates[] {
        return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    }

    /**
     * Douglas-Peucker on each ring, for drawing a preview map only. Unlike
     * ST_SimplifyPreserveTopology it may produce self-intersections, which
     * do not matter on a map. Rings that collapse are dropped, as are polygons
     * whose outer ring collapses.
     */
    public static simplifyForPreview(geometry: PolygonalGeometry, tolerance: number): { type: 'MultiPolygon'; coordinates: PolygonCoordinates[] } | null {
        const polygons: PolygonCoordinates[] = [];
        for (const polygon of RegionGeometryUtils.toPolygons(geometry)) {
            const rings: Ring[] = [];
            for (let r = 0; r < polygon.length; r++) {
                const ring = RegionGeometryUtils.simplifyRing(polygon[r], tolerance);
                if (ring.length >= 4) {
                    rings.push(ring);
                } else if (r === 0) {
                    break; // the outer ring collapsed, so the whole polygon goes
                }
            }
            if (rings.length > 0) polygons.push(rings);
        }
        return polygons.length > 0 ? { type: 'MultiPolygon', coordinates: polygons } : null;
    }

    private static simplifyRing(ring: Ring, tolerance: number): Ring {
        if (ring.length <= 4) return ring.map(p => [p[0], p[1]]);

        const keep = new Uint8Array(ring.length);
        keep[0] = 1;
        keep[ring.length - 1] = 1;
        const squaredTolerance = tolerance * tolerance;

        // Iterative, so a ring with hundreds of thousands of vertices cannot overflow the stack.
        const stack: [number, number][] = [[0, ring.length - 1]];
        while (stack.length > 0) {
            const [first, last] = stack.pop()!;
            let maxDistance = 0;
            let index = -1;
            for (let i = first + 1; i < last; i++) {
                const distance = RegionGeometryUtils.squaredSegmentDistance(ring[i], ring[first], ring[last]);
                if (distance > maxDistance) {
                    maxDistance = distance;
                    index = i;
                }
            }
            if (index !== -1 && maxDistance > squaredTolerance) {
                keep[index] = 1;
                stack.push([first, index], [index, last]);
            }
        }

        // Rounded to 5 decimals (about 1 m), which halves the size of the preview.
        const result: Ring = [];
        for (let i = 0; i < ring.length; i++) {
            if (keep[i]) result.push([Math.round(ring[i][0] * 1e5) / 1e5, Math.round(ring[i][1] * 1e5) / 1e5]);
        }
        return result;
    }

    private static squaredSegmentDistance(p: Position, a: Position, b: Position): number {
        let x = a[0], y = a[1];
        let dx = b[0] - x, dy = b[1] - y;
        if (dx !== 0 || dy !== 0) {
            const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
            if (t > 1) {
                x = b[0]; y = b[1];
            } else if (t > 0) {
                x += dx * t; y += dy * t;
            }
        }
        dx = p[0] - x;
        dy = p[1] - y;
        return dx * dx + dy * dy;
    }

    /**
     * Encodes polygons as a little-endian 2D WKB MultiPolygon, which PostGIS
     * reads far faster than GeoJSON. Any Z or M values are dropped.
     */
    public static toMultiPolygonWkb(polygons: PolygonCoordinates[]): Buffer {
        let size = 1 + 4 + 4;
        for (const polygon of polygons) {
            size += 1 + 4 + 4;
            for (const ring of polygon) size += 4 + ring.length * 16;
        }

        const buffer = Buffer.allocUnsafe(size);
        let offset = 0;
        const writeHeader = (type: number, count: number): void => {
            buffer.writeUInt8(1, offset); // little-endian
            buffer.writeUInt32LE(type, offset + 1);
            buffer.writeUInt32LE(count, offset + 5);
            offset += 9;
        };

        writeHeader(6, polygons.length); // MultiPolygon
        for (const polygon of polygons) {
            writeHeader(3, polygon.length); // Polygon
            for (const ring of polygon) {
                buffer.writeUInt32LE(ring.length, offset);
                offset += 4;
                for (const position of ring) {
                    buffer.writeDoubleLE(position[0], offset);
                    buffer.writeDoubleLE(position[1], offset + 8);
                    offset += 16;
                }
            }
        }
        return buffer;
    }
}
