import { computed, nextTick, watch } from 'vue';
import type L from 'leaflet';
import { createMapTileLayer, getMapTileDefinition } from '@/lib/mapTiles';
import { useSettingsStore } from '@/stores/settings';
import { useThemeStore } from '@/stores/theme';

/**
 * Show the user's chosen background map style on a Leaflet map, and swap it
 * when the style setting or the light/dark theme changes.
 *
 * The map appears before the page has loaded the user's settings. Adding
 * tiles straight away meant every page load first downloaded and showed the
 * default style, then replaced it with the chosen one (e.g. OpenStreetMap
 * flashing before the simple style). So while a settings request is in
 * progress, the tiles wait for it. Pages that do not load settings (such as
 * a public map), or that already have them, get tiles immediately, and a
 * failed request falls back to the default style rather than no map.
 *
 * @param getMap Returns the map once it exists (null before mount / after unmount).
 */
export function useMapTileLayer(getMap: () => L.Map | null) {
    const settingsStore = useSettingsStore();
    const themeStore = useThemeStore();
    const definition = computed(() => getMapTileDefinition(settingsStore.settings.map_tile_set, themeStore.dark));

    let layer: L.LayerGroup | null = null;
    let shownId: string | null = null;

    /** Show the current style, unless settings are still loading or it is already shown. */
    function sync() {
        const map = getMap();
        if (!map || settingsStore.loading) return;
        if (layer && shownId === definition.value.id) return;
        if (layer) map.removeLayer(layer);
        layer = createMapTileLayer(definition.value).addTo(map);
        shownId = definition.value.id;
    }

    /**
     * Call once the map has been created (in `onMounted`). Deferred a tick:
     * a child component's `onMounted` runs before its parent's, which is
     * where pages start loading the settings.
     */
    function attach() {
        void nextTick(sync);
    }

    /** Forget the layer when the map is removed (map.remove() drops it). */
    function detach() {
        layer = null;
        shownId = null;
    }

    watch([() => definition.value.id, () => settingsStore.loading], () => sync());

    return { definition, attach, detach, sync };
}
