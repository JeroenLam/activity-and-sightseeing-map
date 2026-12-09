import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import L from 'leaflet';
import { i18n } from '@/i18n';
import MapContainer from '@/components/map/MapContainer.vue';
import type { LocationFeature } from '@/types';
import type { WebGLLocationMarker } from '@/lib/webglMarkerLayer';
import type { MarkerDrawParams, MarkerGLRenderer } from '@/lib/webglMarkerProgram';

/**
 * MapContainer with the WebGL marker layer. happy-dom has no WebGL, so the
 * GPU part (`webglMarkerProgram`) is replaced by a stub that records draw
 * calls; everything else (Leaflet integration, reconciliation, atlas
 * bookkeeping, hit testing, the popup flow, context loss) runs for real.
 */

const draws: MarkerDrawParams[] = [];
const atlases: HTMLCanvasElement[] = [];
let contextLost = false;
/** Largest canvas the stub "GPU" accepts, and the cap on the allocated buffer. */
let maxCanvasSize: [number, number] = [16384, 16384];
let bufferCap: [number, number] = [Infinity, Infinity];
let glCanvas: HTMLCanvasElement | null = null;
const stub: MarkerGLRenderer & { restore: ReturnType<typeof vi.fn> } = {
    maxTextureSize: 4096,
    get maxCanvasSize() { return maxCanvasSize; },
    // Like a browser that caps the drawing buffer below the canvas size.
    drawingBufferSize: () => [Math.min(glCanvas!.width, bufferCap[0]), Math.min(glCanvas!.height, bufferCap[1])],
    setAtlas: (canvas) => { atlases.push(canvas); },
    draw: (params) => { draws.push({ ...params, instances: params.instances.slice(0, params.count * 4) }); },
    isContextLost: () => contextLost,
    restore: vi.fn(() => true),
    dispose: () => {},
};
vi.mock('@/lib/webglMarkerProgram', () => ({
    createMarkerGLRenderer: (canvas: HTMLCanvasElement) => {
        glCanvas = canvas;
        return stub;
    },
}));
vi.mock('@mdi/js', () => ({ mdiBank: 'M-bank' }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

if (!('ResizeObserver' in globalThis)) {
    (globalThis as Record<string, unknown>).ResizeObserver = class {
        observe() {}
        disconnect() {}
    };
}

// happy-dom has no 2D canvas (used to rasterize the atlas); accept all calls.
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return new Proxy({}, { get: (_t, prop) => (prop === 'canvas' ? this : () => undefined), set: () => true });
} as unknown as HTMLCanvasElement['getContext'];

function feature(id: string, overrides: Partial<LocationFeature['properties']> = {}, lng = 5.1, lat = 52.1): LocationFeature {
    return {
        type: 'Feature',
        id,
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: {
            name: `Place ${id}`,
            type: { id: 'museum', name: 'Museum', color: '#ff0000', icon: '' },
            city: '',
            country: '',
            address: null,
            link: null,
            years_visited: [],
            visited_unknown_year: false,
            rating: null,
            comments: null,
            tags: [],
            created_at: null,
            updated_at: null,
            ...overrides,
        },
    };
}

let map: L.Map;
const originalMap = L.map;

function mountMap(features: LocationFeature[], markerSize = 20) {
    return mount(MapContainer, {
        attachTo: document.body,
        props: { features, markerSize, visitedOpacity: 1, unvisitedOpacity: 1 },
        global: { plugins: [i18n] },
    });
}

type Wrapper = ReturnType<typeof mountMap>;
const exposed = (wrapper: Wrapper) =>
    wrapper.vm as unknown as { getMarkerLayers(): WebGLLocationMarker[]; getMarkerRenderer(): string };
const markers = (wrapper: Wrapper) => exposed(wrapper).getMarkerLayers();
const lastDraw = () => draws[draws.length - 1];
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const canvas = () => document.querySelector<HTMLCanvasElement>('.leaflet-overlay-pane canvas.leaflet-webgl-markers')!;

/** Dispatch a mouse event on the marker canvas at a marker's position. */
function mouseAt(type: string, latlng: L.LatLngExpression, dx = 0) {
    const point = map.latLngToContainerPoint(latlng);
    canvas().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: point.x + dx, clientY: point.y }));
}

describe('MapContainer with WebGL markers', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        localStorage.clear();
        setActivePinia(createPinia());
        draws.length = 0;
        atlases.length = 0;
        contextLost = false;
        maxCanvasSize = [16384, 16384];
        bufferCap = [Infinity, Infinity];
        stub.restore.mockClear();
        vi.spyOn(L, 'map').mockImplementation((...args: Parameters<typeof L.map>) => {
            map = originalMap(...args);
            return map;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('draws markers with the WebGL layer, without marker DOM elements', async () => {
        const wrapper = mountMap([feature('a'), feature('b')]);
        expect(exposed(wrapper).getMarkerRenderer()).toBe('webgl');
        expect(canvas()).not.toBeNull();
        expect(document.querySelectorAll('.leaflet-marker-icon')).toHaveLength(0);

        await frame();
        const last = lastDraw();
        expect(last.count).toBe(2);
        wrapper.unmount();
    });

    it('rasterizes each distinct appearance once and draws all markers in one call', async () => {
        const wrapper = mountMap([
            feature('a'),
            feature('b'),
            feature('c', { years_visited: [2020] }),
            feature('d', { type: { id: 'park', name: 'Park', color: '#00ff00', icon: '' } }),
        ]);
        await frame();
        draws.length = 0;
        atlases.length = 0;

        // A re-render with the same appearances reuses the atlas.
        await wrapper.setProps({ features: [feature('a'), feature('b'), feature('c', { years_visited: [2020] })] });
        await frame();
        expect(draws).toHaveLength(1);
        expect(draws[0].count).toBe(3);
        expect(atlases).toHaveLength(0);
        // a and b share an atlas cell, c (visited) has its own.
        const uv = (i: number) => [...draws[0].instances.slice(4 * i + 2, 4 * i + 4)];
        expect(uv(0)).toEqual(uv(1));
        expect(uv(2)).not.toEqual(uv(0));

        // A new marker size needs new cells.
        await wrapper.setProps({ markerSize: 32 });
        await frame();
        expect(atlases).toHaveLength(1);
        expect(lastDraw().cellSize).toBeGreaterThan(32);
        wrapper.unmount();
    });

    it('reconciles markers like the canvas renderer', async () => {
        const a = feature('a');
        const b = feature('b');
        const wrapper = mountMap([a, b]);
        const markerA = markers(wrapper).find((m) => m.getLatLng().lng === 5.1)!;

        await wrapper.setProps({ features: [a] });
        expect(markers(wrapper)).toEqual([markerA]);
        await wrapper.setProps({ features: [a, b] });
        expect(markers(wrapper)).toContain(markerA);

        await wrapper.setProps({ features: [feature('a', { years_visited: [2026] }, 6.2), b] });
        expect(markers(wrapper)).toContain(markerA);
        expect(markerA.markerStyle.visited).toBe(true);
        expect(markerA.getLatLng().lng).toBe(6.2);
        wrapper.unmount();
    });

    it('opens the popup when a marker is clicked on the canvas, and not next to it', async () => {
        const wrapper = mountMap([feature('a', { name: 'First' }, 5.1), feature('b', { name: 'Second' }, 5.5)]);
        await frame();

        mouseAt('click', [52.1, 5.1], -15); // just outside the 20px square
        await nextTick();
        expect(document.querySelector('.leaflet-popup-content')).toBeNull();

        mouseAt('click', [52.1, 5.5], 9); // inside the 20px square
        await nextTick();
        expect(document.querySelector('.leaflet-popup-content')?.textContent).toContain('Second');

        document.querySelector<HTMLButtonElement>('.popup-edit')?.click();
        expect(wrapper.emitted('edit')?.[0]?.[0]).toMatchObject({ id: 'b' });
        expect(document.querySelector('.leaflet-popup-content')).toBeNull();
        wrapper.unmount();
    });

    it('gives the topmost of overlapping markers the click', async () => {
        const wrapper = mountMap([feature('a', { name: 'Below' }), feature('b', { name: 'Above' })]);
        await frame();
        mouseAt('click', [52.1, 5.1]);
        await nextTick();
        expect(document.querySelector('.leaflet-popup-content')?.textContent).toContain('Above');
        wrapper.unmount();
    });

    it('shows the pointer cursor while hovering a marker', async () => {
        const wrapper = mountMap([feature('a')]);
        await frame();
        mouseAt('mousemove', [52.1, 5.1]);
        expect(canvas().classList.contains('leaflet-interactive')).toBe(true);
        canvas().dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        expect(canvas().classList.contains('leaflet-interactive')).toBe(false);
        wrapper.unmount();
    });

    it('pauses drawing on context loss and rebuilds GPU state on restore', async () => {
        const wrapper = mountMap([feature('a')]);
        await frame();
        draws.length = 0;

        contextLost = true;
        canvas().dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        await wrapper.setProps({ features: [feature('a'), feature('b')] });
        await frame();
        expect(draws).toHaveLength(0);

        contextLost = false;
        atlases.length = 0;
        canvas().dispatchEvent(new Event('webglcontextrestored'));
        expect(stub.restore).toHaveBeenCalledOnce();
        expect(atlases).toHaveLength(1); // atlas re-rasterized and uploaded
        expect(lastDraw().count).toBe(2);
        wrapper.unmount();
    });

    describe('canvas resolution on large screens', () => {
        // A 1000x600 map; with the default padding (0.5) the canvas covers
        // 2000x1200 CSS pixels. happy-dom's devicePixelRatio is 1.
        beforeEach(() => {
            // A new Point per call: Leaflet modifies returned sizes in place.
            vi.spyOn(L.Map.prototype, 'getSize').mockImplementation(() => L.point(1000, 600));
        });

        /** Canvas pixel position of the first drawn marker. */
        const firstCenter = () => [...lastDraw().instances.slice(0, 2)];

        it('draws at the device pixel ratio when the canvas fits', async () => {
            const wrapper = mountMap([feature('a', {}, 5.3, 52.1)]); // the map center
            await frame();
            expect([canvas().width, canvas().height]).toEqual([2000, 1200]);
            expect([lastDraw().width, lastDraw().height]).toEqual([2000, 1200]);
            expect(firstCenter()).toEqual([1000, 600]);
            wrapper.unmount();
        });

        it('lowers the resolution to stay within the GPU limits', async () => {
            maxCanvasSize = [1500, 1500];
            const wrapper = mountMap([feature('a', {}, 5.3, 52.1)]);
            await frame();
            // scale 0.75: 2000x1200 CSS px -> 1500x900 canvas px.
            expect([canvas().width, canvas().height]).toEqual([1500, 900]);
            expect(canvas().style.width).toBe('2000px');
            expect([lastDraw().width, lastDraw().height]).toEqual([1500, 900]);
            // Marker positions use the same scale, so they stay on the map center.
            expect(firstCenter()).toEqual([750, 450]);
            wrapper.unmount();
        });

        it('fits the canvas to a drawing buffer the browser capped below the request', async () => {
            // Regression: the browser allocated a smaller buffer than the canvas
            // size, and markers were drawn shifted and shrunk, away from where
            // clicks are hit-tested.
            bufferCap = [1000, 1000];
            const wrapper = mountMap([feature('a', {}, 5.3, 52.1)]);
            await frame();
            expect([canvas().width, canvas().height]).toEqual([1000, 600]);
            expect(stub.drawingBufferSize()).toEqual([1000, 600]);
            expect([lastDraw().width, lastDraw().height]).toEqual([1000, 600]);
            expect(firstCenter()).toEqual([500, 300]);

            // Clicking where the marker is drawn still opens its popup.
            mouseAt('click', [52.1, 5.3]);
            await nextTick();
            expect(document.querySelector('.leaflet-popup-content')?.textContent).toContain('Place a');
            wrapper.unmount();
        });
    });
});
