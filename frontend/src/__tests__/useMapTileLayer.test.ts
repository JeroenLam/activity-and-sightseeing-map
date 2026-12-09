import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import L from 'leaflet';
import { useMapTileLayer } from '@/composables/useMapTileLayer';
import { useSettingsStore } from '@/stores/settings';
import { useThemeStore } from '@/stores/theme';

/**
 * useMapTileLayer shows the chosen map style, and waits for settings that
 * are being loaded instead of first showing (and downloading) the default.
 */

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }));

/** A component owning a real Leaflet map with the tile layer attached. */
const MapHost = defineComponent({
    setup() {
        let map: L.Map | null = null;
        let el: HTMLDivElement | null = null;
        const tiles = useMapTileLayer(() => map);
        onMounted(() => {
            el = document.createElement('div');
            document.body.appendChild(el);
            map = L.map(el).setView([52, 5], 6);
            tiles.attach();
        });
        onUnmounted(() => {
            map?.remove();
            map = null;
            el?.remove();
            tiles.detach();
        });
        return () => h('div');
    },
});

/** Number of tile layers on the map. */
const tileLayerCount = () => [...document.querySelectorAll('.leaflet-tile-pane .leaflet-layer')].length;

describe('useMapTileLayer', () => {
    let tileLayer: MockInstance<typeof L.tileLayer>;

    beforeEach(() => {
        document.body.innerHTML = '';
        localStorage.clear();
        setActivePinia(createPinia());
        useThemeStore().dark = false;
        tileLayer = vi.spyOn(L, 'tileLayer');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const requestedUrls = () => tileLayer.mock.calls.map(([url]) => String(url));

    it('shows the current style right away when no settings are loading', async () => {
        useSettingsStore().settings.map_tile_set = 'simple';
        const wrapper = mount(MapHost);
        await nextTick();
        expect(requestedUrls()).toEqual([
            expect.stringContaining('World_Light_Gray_Base'),
            expect.stringContaining('World_Light_Gray_Reference'),
        ]);
        expect(tileLayerCount()).toBe(2);
        wrapper.unmount();
    });

    it('waits for settings being loaded instead of showing the default style first', async () => {
        const settings = useSettingsStore();
        settings.loading = true;
        const wrapper = mount(MapHost);
        await nextTick();
        expect(tileLayer).not.toHaveBeenCalled();

        settings.settings = { ...settings.settings, map_tile_set: 'terrain' };
        settings.loading = false;
        await nextTick();
        expect(requestedUrls()).toEqual([
            expect.stringContaining('World_Terrain_Base'),
            expect.stringContaining('World_Boundaries_and_Places'),
        ]);
        wrapper.unmount();
    });

    it('falls back to the default style when loading the settings fails', async () => {
        const settings = useSettingsStore();
        settings.loading = true;
        const wrapper = mount(MapHost);
        await nextTick();
        settings.loading = false; // request failed: settings keep their defaults
        await nextTick();
        expect(requestedUrls()).toEqual([expect.stringContaining('openstreetmap')]);
        wrapper.unmount();
    });

    it('swaps the layers when the style or the theme changes, without duplicates', async () => {
        const settings = useSettingsStore();
        settings.settings.map_tile_set = 'simple';
        const wrapper = mount(MapHost);
        await nextTick();

        useThemeStore().dark = true;
        await nextTick();
        expect(requestedUrls().slice(2)).toEqual([
            expect.stringContaining('World_Dark_Gray_Base'),
            expect.stringContaining('World_Dark_Gray_Reference'),
        ]);
        expect(tileLayerCount()).toBe(2);

        settings.settings = { ...settings.settings, map_tile_set: 'carto-voyager' };
        await nextTick();
        expect(requestedUrls()[requestedUrls().length - 1]).toContain('voyager');
        expect(tileLayerCount()).toBe(1);

        // Unrelated settings changes do not rebuild the layer.
        const calls = tileLayer.mock.calls.length;
        settings.settings = { ...settings.settings, show_ratings: false };
        await nextTick();
        expect(tileLayer.mock.calls.length).toBe(calls);
        wrapper.unmount();
    });
});
