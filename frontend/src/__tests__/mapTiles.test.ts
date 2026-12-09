import { describe, expect, it, vi } from 'vitest';
import L from 'leaflet';
import {
    createMapTileLayer,
    getMapTileDefinition,
    MAP_TILE_GROUPS,
    MAP_TILE_OPTIONS,
    resolveMapTileSet,
} from '@/lib/mapTiles';
import type { MapTileSet } from '@/types';
import en from '@/i18n/en.json';
import nl from '@/i18n/nl.json';

describe('mapTiles', () => {
    it('resolves auto to openstreetmap in light mode', () => {
        expect(resolveMapTileSet('auto', false)).toBe('openstreetmap');
    });

    it('resolves auto to carto-dark in dark mode', () => {
        expect(resolveMapTileSet('auto', true)).toBe('carto-dark');
    });

    it('resolves the simple style to its light or dark variant from the theme', () => {
        expect(resolveMapTileSet('simple', false)).toBe('simple-light');
        expect(resolveMapTileSet('simple', true)).toBe('simple-dark');
    });

    it('returns the specific requested tile set unchanged', () => {
        expect(resolveMapTileSet('opentopomap', true)).toBe('opentopomap');
        expect(resolveMapTileSet('simple-dark', false)).toBe('simple-dark');
    });

    it('falls back to auto for a style it does not know', () => {
        expect(resolveMapTileSet('retired-style' as MapTileSet, true)).toBe('carto-dark');
    });

    it('returns a usable tile definition with url and attribution', () => {
        const definition = getMapTileDefinition('esri-world-imagery', false);
        expect(definition.url).toContain('arcgisonline');
        expect(definition.options.attribution).toContain('Esri');
    });

    it('has a definition with a tile URL for every option', () => {
        for (const { id } of MAP_TILE_OPTIONS) {
            for (const dark of [false, true]) {
                const definition = getMapTileDefinition(id, dark);
                expect(definition.url).toMatch(/^https:\/\//);
                for (const part of ['{z}', '{x}', '{y}']) expect(definition.url).toContain(part);
                expect(definition.options.attribution).toBeTruthy();
            }
        }
    });

    it('builds the simple styles from a plain base plus a place-name layer', () => {
        const light = getMapTileDefinition('simple-light', false);
        const dark = getMapTileDefinition('simple-dark', false);
        expect(light.url).toContain('World_Light_Gray_Base');
        expect(light.overlays?.map((o) => o.url)).toEqual([expect.stringContaining('World_Light_Gray_Reference')]);
        expect(dark.url).toContain('World_Dark_Gray_Base');
        expect(dark.overlays?.map((o) => o.url)).toEqual([expect.stringContaining('World_Dark_Gray_Reference')]);
    });

    it('adds borders and place names on top of the terrain and hybrid satellite styles', () => {
        for (const id of ['terrain', 'esri-hybrid'] as const) {
            const definition = getMapTileDefinition(id, false);
            expect(definition.overlays?.[0].url).toContain('World_Boundaries_and_Places');
        }
        expect(getMapTileDefinition('esri-world-imagery', false).overlays).toBeUndefined();
    });

    it('keeps zooming past the last published tile level by enlarging it', () => {
        const simple = getMapTileDefinition('simple-light', false);
        expect(simple.options.maxNativeZoom).toBe(16);
        expect(simple.options.maxZoom).toBeGreaterThanOrEqual(18);
        expect(getMapTileDefinition('terrain', false).options.maxNativeZoom).toBe(13);
    });

    it('groups every option, in picker order', () => {
        expect(MAP_TILE_OPTIONS.map((option) => option.id)).toEqual([
            'auto',
            'simple',
            'simple-light',
            'simple-dark',
            'carto-light',
            'carto-dark',
            'openstreetmap',
            'carto-voyager',
            'opentopomap',
            'terrain',
            'esri-world-imagery',
            'esri-hybrid',
        ]);
        for (const option of MAP_TILE_OPTIONS) expect(MAP_TILE_GROUPS).toContain(option.group);
    });

    it('has English and Dutch names for translated options and groups', () => {
        const lookup = (messages: unknown, key: string) =>
            key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
        for (const messages of [en, nl]) {
            for (const option of MAP_TILE_OPTIONS) {
                if (option.labelKey) expect(lookup(messages, option.labelKey)).toEqual(expect.any(String));
            }
            for (const group of MAP_TILE_GROUPS) {
                expect(lookup(messages, `profile.mapTileGroups.${group}`)).toEqual(expect.any(String));
            }
        }
    });
});

describe('createMapTileLayer', () => {
    it('creates one tile layer for a single-layer style', () => {
        const group = createMapTileLayer(getMapTileDefinition('openstreetmap', false));
        const layers = group.getLayers() as L.TileLayer[];
        expect(layers).toHaveLength(1);
        expect(layers[0]).toBeInstanceOf(L.TileLayer);
    });

    it('stacks overlays above the base, in order', () => {
        const tileLayer = vi.spyOn(L, 'tileLayer');
        const definition = getMapTileDefinition('simple-dark', false);
        const group = createMapTileLayer(definition);
        expect(group.getLayers()).toHaveLength(2);
        expect(tileLayer.mock.calls.map(([url]) => url)).toEqual([definition.url, definition.overlays![0].url]);
        tileLayer.mockRestore();
    });

    it('adds and removes all its layers with the map', () => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const map = L.map(el).setView([52, 5], 6);
        const group = createMapTileLayer(getMapTileDefinition('terrain', false)).addTo(map);
        const tilePanes = () => el.querySelectorAll('.leaflet-tile-pane .leaflet-layer');
        expect(tilePanes()).toHaveLength(2);
        map.removeLayer(group);
        expect(tilePanes()).toHaveLength(0);
        map.remove();
        el.remove();
    });
});
