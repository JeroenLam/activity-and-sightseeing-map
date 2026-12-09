import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import L from 'leaflet';
import { i18n } from '@/i18n';
import MapContainer from '@/components/map/MapContainer.vue';
import type { LocationFeature } from '@/types';
import type { LocationCanvasMarker } from '@/lib/canvasLocationMarker';

/**
 * MapContainer draws markers on a Leaflet canvas and reconciles them with its `features` prop instead
 * of rebuilding them all on every change. These tests run real Leaflet in
 * happy-dom and check that markers are reused, added, removed and updated
 * as features change.
 */
vi.mock('@mdi/js', () => ({ mdiBank: 'M-bank' }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

if (!('ResizeObserver' in globalThis)) {
    (globalThis as Record<string, unknown>).ResizeObserver = class {
        observe() {}
        disconnect() {}
    };
}

// happy-dom's cancelAnimationFrame does not cancel the frames it schedules,
// so a canvas redraw that Leaflet cancels when the map is removed still runs
// afterwards, on a destroyed canvas. Skip such stale redraws.
const canvasProto = L.Canvas.prototype as unknown as { _redraw(): void; _ctx?: unknown };
const originalRedraw = canvasProto._redraw;
canvasProto._redraw = function (this: typeof canvasProto) {
    if (this._ctx) originalRedraw.call(this);
};

// happy-dom has no 2D canvas; drawing calls only need to be accepted.
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return new Proxy({}, { get: (_t, prop) => (prop === 'canvas' ? this : () => undefined), set: () => true });
} as unknown as HTMLCanvasElement['getContext'];

function feature(id: string, overrides: Partial<LocationFeature['properties']> = {}, lng = 5.1): LocationFeature {
    return {
        type: 'Feature',
        id,
        geometry: { type: 'Point', coordinates: [lng, 52.1] },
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

function mountMap(features: LocationFeature[], markerSize = 20) {
    return mount(MapContainer, {
        attachTo: document.body,
        props: { features, markerSize, visitedOpacity: 1, unvisitedOpacity: 1 },
        global: { plugins: [i18n] },
    });
}

type Wrapper = ReturnType<typeof mountMap>;
const markers = (wrapper: Wrapper) =>
    (wrapper.vm as unknown as { getMarkerLayers(): LocationCanvasMarker[] }).getMarkerLayers();

describe('MapContainer marker reconciliation', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        localStorage.clear();
        setActivePinia(createPinia());
    });

    it('renders one marker per feature and skips features at 0,0', () => {
        const atOrigin = feature('zero');
        atOrigin.geometry.coordinates = [0, 0];
        const wrapper = mountMap([feature('a'), feature('b'), atOrigin]);
        expect(markers(wrapper)).toHaveLength(2);
        wrapper.unmount();
    });

    it('draws markers on a canvas instead of creating marker DOM elements', () => {
        const wrapper = mountMap([feature('a'), feature('b')]);
        expect(document.querySelectorAll('.leaflet-marker-icon')).toHaveLength(0);
        expect(document.querySelector('.leaflet-overlay-pane canvas')).not.toBeNull();
        wrapper.unmount();
    });

    it('reuses existing markers when features are filtered out and back in', async () => {
        const a = feature('a');
        const b = feature('b');
        const c = feature('c');
        const wrapper = mountMap([a, b, c]);
        const markerA = markers(wrapper)[0];

        await wrapper.setProps({ features: [a, c] });
        expect(markers(wrapper)).toHaveLength(2);
        expect(markers(wrapper)).toContain(markerA); // marker for `a` was not recreated

        await wrapper.setProps({ features: [a, b, c] });
        expect(markers(wrapper)).toHaveLength(3);
        expect(markers(wrapper)).toContain(markerA);
        wrapper.unmount();
    });

    it('restyles a marker whose feature became visited', async () => {
        const wrapper = mountMap([feature('a')]);
        const [marker] = markers(wrapper);
        expect(marker.markerStyle.visited).toBe(false);

        await wrapper.setProps({ features: [feature('a', { years_visited: [2026] })] });

        expect(markers(wrapper)).toEqual([marker]);
        expect(marker.markerStyle.visited).toBe(true);
        wrapper.unmount();
    });

    it('moves (rather than recreates) a marker whose coordinates changed', async () => {
        const wrapper = mountMap([feature('a', {}, 5.1)]);
        const [marker] = markers(wrapper);

        await wrapper.setProps({ features: [feature('a', {}, 6.2)] });

        expect(markers(wrapper)).toEqual([marker]);
        expect(marker.getLatLng().lng).toBe(6.2);
        wrapper.unmount();
    });

    it('applies a new marker size and opacity to all markers', async () => {
        const wrapper = mountMap([feature('a'), feature('b')], 20);
        expect(markers(wrapper)[0].markerStyle.size).toBe(20);

        await wrapper.setProps({ markerSize: 32, unvisitedOpacity: 0.5 });

        for (const marker of markers(wrapper)) {
            expect(marker.markerStyle.size).toBe(32);
            expect(marker.markerStyle.opacity).toBe(0.5);
            expect(marker.getRadius()).toBeGreaterThan(16);
        }
        wrapper.unmount();
    });

    it('builds the popup from the current feature when it opens', async () => {
        const wrapper = mountMap([feature('a', { name: 'Old name' })]);
        await wrapper.setProps({ features: [feature('a', { name: 'New name' })] });

        markers(wrapper)[0].fire('click');
        await nextTick();

        const popup = document.querySelector('.leaflet-popup-content');
        expect(popup?.textContent).toContain('New name');
        expect(popup?.textContent).not.toContain('Old name');
        wrapper.unmount();
    });

    it('emits add-year with the current feature from the popup button and closes the popup', async () => {
        const wrapper = mountMap([feature('a')]);
        markers(wrapper)[0].fire('click');
        await nextTick();

        document.querySelector<HTMLButtonElement>('.popup-add-year')?.click();

        expect(wrapper.emitted('add-year')?.[0]?.[0]).toMatchObject({ id: 'a' });
        expect(document.querySelector('.leaflet-popup-content')).toBeNull();
        wrapper.unmount();
    });

    it('reuses one popup across markers', async () => {
        const wrapper = mountMap([feature('a', { name: 'First' }), feature('b', { name: 'Second' })]);
        const [first, second] = markers(wrapper);

        first.fire('click');
        second.fire('click');
        await nextTick();

        const popups = document.querySelectorAll('.leaflet-popup-content');
        expect(popups).toHaveLength(1);
        expect(popups[0].textContent).toContain('Second');
        wrapper.unmount();
    });

    it('adds the type icon to markers once the icon path has loaded', async () => {
        const wrapper = mountMap([feature('a', { type: { id: 't', name: 'T', color: '#000', icon: 'bank' } })]);
        expect(markers(wrapper)[0].markerStyle.iconPath).toBe('');

        for (let i = 0; i < 5; i++) await flushPromises();
        await nextTick();

        expect(markers(wrapper)[0].markerStyle.iconPath).toBe('M-bank');
        wrapper.unmount();
    });

    it('does not re-emit bounds-change when the visible features did not change', async () => {
        // happy-dom does no real layout, so pin the map's bounds.
        const getBounds = vi.spyOn(L.Map.prototype, 'getBounds').mockReturnValue(L.latLngBounds([50, 3], [54, 8]));
        const a = feature('a');
        const wrapper = mountMap([a]);
        expect(wrapper.emitted('bounds-change')?.[0]?.[0]).toEqual([a]);
        const count = wrapper.emitted('bounds-change')?.length ?? 0;
        expect(count).toBe(1);

        await wrapper.setProps({ markerSize: 30 }); // re-renders markers, same features
        expect(wrapper.emitted('bounds-change')).toHaveLength(1);

        await wrapper.setProps({ features: [a, feature('b')] });
        expect(wrapper.emitted('bounds-change')).toHaveLength(2);
        wrapper.unmount();
        getBounds.mockRestore();
    });
});
