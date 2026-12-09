/**
 * Uniform-grid spatial index for hit testing map markers on the CPU.
 *
 * The WebGL marker layer draws everything on the GPU, so the browser can
 * no longer tell which marker is under the pointer; the layer answers that
 * itself from the markers' projected screen positions. A linear scan over
 * all markers on every `mousemove` would be fine for hundreds of markers but
 * grows with the data, so the positions are bucketed into square grid cells
 * once per (re)projection and a query only looks at the few cells around
 * the pointer.
 *
 * Markers are squares centered on their point, and the topmost marker wins
 * when several overlap. Markers are drawn in index order, so "topmost"
 * means "highest index", matching Leaflet's canvas renderer, which also
 * hands a click to the last-drawn layer under the pointer.
 */

export interface HitGrid {
    /** Grid cell edge length, in the same units as the points. */
    cellSize: number;
    /** Cell key -> marker indices in that cell, ascending. */
    cells: Map<number, number[]>;
    /** Interleaved `x0, y0, x1, y1, ...` marker centers. */
    points: Float64Array | Float32Array;
    count: number;
}

/**
 * Key for grid cell `(cx, cy)`. Cell coordinates stay far below 2^20 in
 * magnitude for any screen-sized area, so packing them into one number is
 * collision-free and avoids allocating string keys.
 */
function cellKey(cx: number, cy: number): number {
    return (cx + 0x80000) * 0x100000 + (cy + 0x80000);
}

/** Bucket `count` points (interleaved x/y in `points`) into a grid. */
export function buildHitGrid(points: Float64Array | Float32Array, count: number, cellSize: number): HitGrid {
    const cells = new Map<number, number[]>();
    for (let i = 0; i < count; i++) {
        const key = cellKey(Math.floor(points[2 * i] / cellSize), Math.floor(points[2 * i + 1] / cellSize));
        const bucket = cells.get(key);
        if (bucket) bucket.push(i);
        else cells.set(key, [i]);
    }
    return { cellSize, cells, points, count };
}

/**
 * Index of the topmost marker whose square of half-width `reach` contains
 * `(x, y)`, or -1 if none does.
 */
export function hitTestGrid(grid: HitGrid, x: number, y: number, reach: number): number {
    const { cellSize, cells, points } = grid;
    const minCx = Math.floor((x - reach) / cellSize);
    const maxCx = Math.floor((x + reach) / cellSize);
    const minCy = Math.floor((y - reach) / cellSize);
    const maxCy = Math.floor((y + reach) / cellSize);
    let best = -1;
    for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
            const bucket = cells.get(cellKey(cx, cy));
            if (!bucket) continue;
            for (let b = bucket.length - 1; b >= 0; b--) {
                const i = bucket[b];
                if (i <= best) break; // ascending buckets: the rest are lower
                if (Math.abs(points[2 * i] - x) <= reach && Math.abs(points[2 * i + 1] - y) <= reach) {
                    best = i;
                    break;
                }
            }
        }
    }
    return best;
}
