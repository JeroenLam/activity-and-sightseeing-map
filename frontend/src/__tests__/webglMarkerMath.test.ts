import { describe, expect, it } from 'vitest';
import {
    atlasCellOrigin,
    atlasCellSize,
    ATLAS_CELL_MARGIN,
    layoutAtlas,
    markerAppearanceKey,
} from '@/lib/markerAtlas';
import { buildHitGrid, hitTestGrid } from '@/lib/markerHitGrid';
import { buildInstanceData, fitCanvasScale, layerPointsToCanvasPixels } from '@/lib/webglMarkerLayer';
import type { LocationMarkerStyle } from '@/lib/canvasLocationMarker';

/**
 * The WebGL marker layer cannot run in happy-dom (no WebGL), so everything
 * it computes on the CPU lives in pure functions tested here: atlas keys
 * and layout, the projection to canvas pixels, the per-instance vertex
 * data and the hit-test grid.
 */

const style = (overrides: Partial<LocationMarkerStyle> = {}): LocationMarkerStyle => ({
    color: '#ff0000',
    visited: false,
    size: 20,
    opacity: 1,
    iconPath: '',
    ...overrides,
});

describe('markerAppearanceKey', () => {
    it('differs for every property that changes the pixels', () => {
        const base = markerAppearanceKey(style());
        expect(markerAppearanceKey(style())).toBe(base);
        expect(markerAppearanceKey(style({ color: '#00ff00' }))).not.toBe(base);
        expect(markerAppearanceKey(style({ visited: true }))).not.toBe(base);
        expect(markerAppearanceKey(style({ size: 24 }))).not.toBe(base);
        expect(markerAppearanceKey(style({ opacity: 0.5 }))).not.toBe(base);
        expect(markerAppearanceKey(style({ iconPath: 'M0 0' }))).not.toBe(base);
    });
});

describe('atlas layout', () => {
    it('sizes cells to the marker plus shadow margin, in even device pixels', () => {
        expect(atlasCellSize(20, 1)).toBe(20 + 2 * ATLAS_CELL_MARGIN);
        expect(atlasCellSize(20, 2)).toBe((20 + 2 * ATLAS_CELL_MARGIN) * 2);
        for (const dpr of [1, 1.25, 1.5, 2, 3]) {
            for (const size of [12, 15, 20, 33]) {
                const cell = atlasCellSize(size, dpr);
                expect(cell % 2).toBe(0);
                expect(cell).toBeGreaterThanOrEqual((size + 2 * ATLAS_CELL_MARGIN) * dpr);
            }
        }
    });

    it('lays cells out in a near-square grid', () => {
        const layout = layoutAtlas(10, 32, 4096);
        expect(layout).toEqual({ cellSize: 32, columns: 4, rows: 3, width: 128, height: 96 });
        expect(atlasCellOrigin(0, layout)).toEqual([0, 0]);
        expect(atlasCellOrigin(3, layout)).toEqual([96, 0]);
        expect(atlasCellOrigin(4, layout)).toEqual([0, 32]);
        expect(atlasCellOrigin(9, layout)).toEqual([32, 64]);
    });

    it('fills the texture up to its size limit and rejects more', () => {
        expect(layoutAtlas(9, 32, 96)).toMatchObject({ columns: 3, rows: 3, width: 96, height: 96 });
        expect(() => layoutAtlas(10, 32, 96)).toThrow();
        expect(() => layoutAtlas(1, 128, 64)).toThrow();
    });

    it('always has room for at least one cell', () => {
        expect(layoutAtlas(0, 16, 64)).toMatchObject({ columns: 1, rows: 1 });
    });
});

describe('layerPointsToCanvasPixels', () => {
    it('offsets by the canvas origin, scales by the pixel ratio and rounds', () => {
        const points = new Float64Array([10, 20, 15.3, -4.6]);
        expect([...layerPointsToCanvasPixels(points, 2, 5, -10, 1)]).toEqual([5, 30, 10, 5]);
        expect([...layerPointsToCanvasPixels(points, 2, 5, -10, 2)]).toEqual([10, 60, 21, 11]);
    });

    it('writes into a provided buffer', () => {
        const out = new Float64Array(6);
        const result = layerPointsToCanvasPixels(new Float64Array([1, 2]), 1, 0, 0, 1, out);
        expect(result).toBe(out);
        expect([...out]).toEqual([1, 2, 0, 0, 0, 0]);
    });
});

describe('fitCanvasScale', () => {
    it('uses the device pixel ratio when the canvas fits', () => {
        expect(fitCanvasScale(2000, 1200, 2, 8192, 8192)).toBe(2);
        expect(fitCanvasScale(2000, 1200, 1.25, 8192, 8192)).toBe(1.25);
    });

    it('reduces the scale so neither side exceeds the limit', () => {
        // 5120x2880 CSS px (a 2560x1440 view plus padding) at 2x is 10240 px wide.
        expect(fitCanvasScale(5120, 2880, 2, 8192, 8192)).toBe(1.6);
        expect(fitCanvasScale(1000, 4000, 2, 8192, 2000)).toBe(0.5);
    });

    it('keeps the pixel ratio for an empty view', () => {
        expect(fitCanvasScale(0, 0, 2, 100, 100)).toBe(2);
    });
});

describe('buildInstanceData', () => {
    it('packs center and atlas cell origin (in texture coordinates) per marker', () => {
        const layout = layoutAtlas(3, 30, 4096); // 2 columns x 2 rows, 60x60
        const data = buildInstanceData(new Float64Array([100, 50, 7, 8]), [0, 3], 2, layout);
        expect([...data]).toEqual([100, 50, 0, 0, 7, 8, 0.5, 0.5]);
    });
});

describe('hit grid', () => {
    const points = new Float64Array([
        100, 100, // 0
        105, 100, // 1 overlaps 0, drawn on top
        300, 300, // 2
        63, 63, //   3 near a cell border
    ]);
    const grid = buildHitGrid(points, 4, 64);

    it('finds the marker whose square contains the point', () => {
        expect(hitTestGrid(grid, 300, 300, 10)).toBe(2);
        expect(hitTestGrid(grid, 309, 291, 10)).toBe(2); // square corner, not a circle
        expect(hitTestGrid(grid, 311, 300, 10)).toBe(-1);
        expect(hitTestGrid(grid, 200, 200, 10)).toBe(-1);
    });

    it('returns the topmost (last drawn) marker where markers overlap', () => {
        expect(hitTestGrid(grid, 102, 100, 10)).toBe(1);
        expect(hitTestGrid(grid, 92, 100, 10)).toBe(0); // only marker 0 reaches here
    });

    it('finds markers across grid cell borders', () => {
        expect(hitTestGrid(grid, 70, 70, 10)).toBe(3);
        expect(hitTestGrid(grid, 56, 56, 10)).toBe(3);
    });

    it('agrees with a linear scan on random data', () => {
        let seed = 7;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        const n = 500;
        const pts = new Float64Array(n * 2).map(() => rnd() * 1000 - 200);
        const g = buildHitGrid(pts, n, 64);
        for (let q = 0; q < 300; q++) {
            const x = rnd() * 1000 - 200;
            const y = rnd() * 1000 - 200;
            let expected = -1;
            for (let i = 0; i < n; i++) {
                if (Math.abs(pts[2 * i] - x) <= 12 && Math.abs(pts[2 * i + 1] - y) <= 12) expected = i;
            }
            expect(hitTestGrid(g, x, y, 12)).toBe(expected);
        }
    });
});
