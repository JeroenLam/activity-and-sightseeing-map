import { describe, expect, it } from 'vitest';
import L from 'leaflet';
import { drawLocationMarker, LocationCanvasMarker, type LocationMarkerStyle } from '@/lib/canvasLocationMarker';

/**
 * The canvas marker must look like the old HTML markers (white border,
 * colored body, circle vs. rounded square, icon) and be clickable over its
 * whole square area. Drawing is checked with a context that records calls.
 */

// happy-dom has no Path2D; the drawing code only passes it to fill().
if (typeof Path2D === 'undefined') {
    (globalThis as Record<string, unknown>).Path2D = class {
        constructor(public d: string) {}
    };
}

type Call = [string, ...unknown[]];

function recordingContext() {
    const calls: Call[] = [];
    const state: Record<string, unknown> = {};
    const ctx = new Proxy(state, {
        get: (target, prop: string) =>
            prop in target ? target[prop] : (...args: unknown[]) => { calls.push([prop, ...args]); },
        set: (target, prop: string, value) => {
            target[prop] = value;
            calls.push([`set:${prop}`, value]);
            return true;
        },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const style = (overrides: Partial<LocationMarkerStyle> = {}): LocationMarkerStyle => ({
    color: '#ff0000',
    visited: false,
    size: 20,
    opacity: 0.8,
    iconPath: '',
    ...overrides,
});

const fills = (calls: Call[]) => {
    // fillStyle in effect at each fill() call
    let fillStyle: unknown;
    const result: unknown[] = [];
    for (const [name, value] of calls) {
        if (name === 'set:fillStyle') fillStyle = value;
        if (name === 'fill') result.push(fillStyle);
    }
    return result;
};

describe('drawLocationMarker', () => {
    it('draws a white border and the type color, with the opacity applied', () => {
        const { ctx, calls } = recordingContext();
        drawLocationMarker(ctx, 50, 50, style());

        expect(fills(calls)).toEqual(['#fff', '#ff0000']);
        expect(calls).toContainEqual(['set:globalAlpha', 0.8]);
        expect(calls[0][0]).toBe('save');
        expect(calls[calls.length - 1][0]).toBe('restore');
    });

    it('centers the outer shape on the given point', () => {
        const { ctx, calls } = recordingContext();
        drawLocationMarker(ctx, 50, 50, style({ size: 20 }));
        // The first moveTo starts the outer shape's top edge.
        const [, , y] = calls.find(([name]) => name === 'moveTo')!;
        expect(y).toBe(40);
    });

    it('uses round corners for unvisited and small ones for visited markers', () => {
        const unvisited = recordingContext();
        drawLocationMarker(unvisited.ctx, 0, 0, style({ visited: false, size: 20 }));
        const visited = recordingContext();
        drawLocationMarker(visited.ctx, 0, 0, style({ visited: true, size: 20 }));

        const firstRadius = (calls: Call[]) => calls.find(([name]) => name === 'arcTo')![5];
        expect(firstRadius(unvisited.calls)).toBe(10);
        expect(firstRadius(visited.calls)).toBe(2);
    });

    it('fills the icon in white when there is an icon path', () => {
        const { ctx, calls } = recordingContext();
        drawLocationMarker(ctx, 0, 0, style({ iconPath: 'M0 0h24v24H0z' }));
        expect(fills(calls)).toEqual(['#fff', '#ff0000', '#fff']);
        // 60% of the 16px area inside the 2px border, from a 24px viewBox.
        const [, scaleX, scaleY] = calls.find(([name]) => name === 'scale')!;
        expect(scaleX).toBeCloseTo(0.4);
        expect(scaleY).toBeCloseTo(0.4);
    });
});

describe('LocationCanvasMarker', () => {
    function placed(size: number) {
        const marker = new LocationCanvasMarker([0, 0], style({ size }));
        const internals = marker as unknown as { _point: L.Point; _renderer: unknown };
        internals._point = L.point(100, 100);
        internals._renderer = { options: { tolerance: 0 } };
        return marker;
    }

    it('hits anywhere in the square marker area, including its corners', () => {
        const marker = placed(20);
        expect(marker._containsPoint(L.point(100, 100))).toBe(true);
        expect(marker._containsPoint(L.point(109, 109))).toBe(true);
        expect(marker._containsPoint(L.point(91, 109))).toBe(true);
    });

    it('does not hit outside the marker', () => {
        const marker = placed(20);
        expect(marker._containsPoint(L.point(100, 130))).toBe(false);
        expect(marker._containsPoint(L.point(70, 100))).toBe(false);
    });

    it('sizes its redraw area to the marker and its shadow', () => {
        const marker = new LocationCanvasMarker([0, 0], style({ size: 20 }));
        expect(marker.getRadius()).toBe(13);
        marker.setMarkerStyle(style({ size: 30 }));
        expect(marker.getRadius()).toBe(18);
        expect(marker.markerStyle.size).toBe(30);
    });
});
