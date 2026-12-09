import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { LocationFeature, LocationType, UserSettings } from '@/types';

/**
 * The app assumes it is always online (issue #26): the data stores must send
 * every change straight to the API, take their new state from the server's
 * response, never queue a change for later and never cache data in browser
 * storage. A failed request (including a network error) must reject and
 * leave the store's state untouched instead of applying an optimistic edit.
 */
vi.mock('@/lib/api', () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import api from '@/lib/api';
import { useLocationsStore } from '@/stores/locations';
import { useTypesStore } from '@/stores/types';
import { useSettingsStore } from '@/stores/settings';

const networkError = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });

function feature(id: string, name = `Place ${id}`, overrides: Partial<LocationFeature['properties']> = {}): LocationFeature {
    return {
        type: 'Feature',
        id,
        geometry: { type: 'Point', coordinates: [4.9, 52.37] },
        properties: {
            name,
            type: null,
            city: 'Amsterdam',
            country: 'NL',
            address: null,
            link: null,
            years_visited: [2020],
            visited_unknown_year: false,
            rating: 3,
            comments: null,
            tags: [],
            created_at: null,
            updated_at: null,
            ...overrides,
        },
    };
}

function locationType(id: string, name = `Type ${id}`): LocationType {
    return { id, name, color: '#ff0000', icon: 'star' };
}

function settings(overrides: Partial<UserSettings> = {}): UserSettings {
    return {
        preferred_language: 'en',
        default_map_lat: null,
        default_map_lng: null,
        default_map_zoom: null,
        map_tile_set: 'auto',
        profile_public: false,
        location_filter: 'show-all',
        show_ratings: true,
        show_comments: true,
        ...overrides,
    };
}

beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.delete).mockReset();
});

describe('locations store writes straight through to the API', () => {
    it('starts empty instead of restoring a cached collection', () => {
        localStorage.setItem('activiteiten-offline-v1:locations', JSON.stringify({
            type: 'FeatureCollection',
            features: [feature('stale')],
        }));
        const store = useLocationsStore();
        expect(store.collection.features).toEqual([]);
    });

    it('createLocation posts the feature and stores the server response', async () => {
        const store = useLocationsStore();
        const saved = feature('server-id', 'New place');
        vi.mocked(api.post).mockResolvedValueOnce({ data: saved });
        const payload = {
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [4.9, 52.37] as [number, number] },
            properties: { name: 'New place' },
        };

        const result = await store.createLocation(payload);

        expect(api.post).toHaveBeenCalledTimes(1);
        expect(api.post).toHaveBeenCalledWith('/api/locations', payload);
        expect(result).toBe(saved);
        expect(store.collection.features).toEqual([saved]);
        expect(localStorage.length).toBe(0);
    });

    it('updateLocation puts the change and stores the server response', async () => {
        const store = useLocationsStore();
        store.setCollection({ type: 'FeatureCollection', features: [feature('loc-1')] });
        const saved = feature('loc-1', 'Place loc-1', { years_visited: [2020, 2024], rating: 5 });
        vi.mocked(api.put).mockResolvedValueOnce({ data: saved });
        const update = { type: 'Feature' as const, properties: { years_visited: [2020, 2024], rating: 5 } };

        await store.updateLocation('loc-1', update);

        expect(api.put).toHaveBeenCalledTimes(1);
        expect(api.put).toHaveBeenCalledWith('/api/locations/loc-1', update);
        expect(store.collection.features[0]).toBe(saved);
        expect(localStorage.length).toBe(0);
    });

    it('deleteLocation deletes on the server before removing the feature', async () => {
        const store = useLocationsStore();
        store.setCollection({ type: 'FeatureCollection', features: [feature('a'), feature('b')] });
        vi.mocked(api.delete).mockResolvedValueOnce({});

        await store.deleteLocation('a');

        expect(api.delete).toHaveBeenCalledWith('/api/locations/a');
        expect(store.collection.features.map((f) => f.id)).toEqual(['b']);
    });

    it('fetchLocations propagates a network error', async () => {
        const store = useLocationsStore();
        vi.mocked(api.get).mockRejectedValueOnce(networkError);

        await expect(store.fetchLocations()).rejects.toBe(networkError);
        expect(store.loading).toBe(false);
    });

    it.each([
        ['createLocation', (s: ReturnType<typeof useLocationsStore>) => s.createLocation({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [1, 2] },
            properties: { name: 'x' },
        }), 'post'],
        ['updateLocation', (s: ReturnType<typeof useLocationsStore>) => s.updateLocation('a', {
            type: 'Feature',
            properties: { rating: null },
        }), 'put'],
        ['deleteLocation', (s: ReturnType<typeof useLocationsStore>) => s.deleteLocation('a'), 'delete'],
    ] as const)('%s rejects on a network error and leaves the collection unchanged', async (_name, action, method) => {
        const store = useLocationsStore();
        const original = [feature('a')];
        store.setCollection({ type: 'FeatureCollection', features: original });
        vi.mocked(api[method]).mockRejectedValueOnce(networkError);

        await expect(action(store)).rejects.toBe(networkError);

        expect(store.collection.features).toBe(original);
        expect(store.collection.features[0].properties.rating).toBe(3);
        expect(localStorage.length).toBe(0);
    });
});

describe('types store writes straight through to the API', () => {
    it('createType posts the payload and stores the server response', async () => {
        const store = useTypesStore();
        const saved = locationType('t-1', 'Museum');
        vi.mocked(api.post).mockResolvedValueOnce({ data: saved });

        await store.createType({ name: 'Museum', color: '#ff0000', icon: 'star' });

        expect(api.post).toHaveBeenCalledWith('/api/types', { name: 'Museum', color: '#ff0000', icon: 'star' });
        expect(store.types).toEqual([saved]);
        expect(localStorage.length).toBe(0);
    });

    it('updateType puts the change and stores the server response', async () => {
        const store = useTypesStore();
        store.types = [locationType('t-1', 'Old')];
        const saved = locationType('t-1', 'New');
        vi.mocked(api.put).mockResolvedValueOnce({ data: saved });

        await store.updateType('t-1', { name: 'New' });

        expect(api.put).toHaveBeenCalledWith('/api/types/t-1', { name: 'New' });
        expect(store.types).toEqual([saved]);
    });

    it('deleteType deletes on the server before removing the type', async () => {
        const store = useTypesStore();
        store.types = [locationType('t-1'), locationType('t-2')];
        vi.mocked(api.delete).mockResolvedValueOnce({});

        await store.deleteType('t-1');

        expect(api.delete).toHaveBeenCalledWith('/api/types/t-1');
        expect(store.types.map((t) => t.id)).toEqual(['t-2']);
    });

    it('rejects on a network error without optimistic changes', async () => {
        const store = useTypesStore();
        store.types = [locationType('t-1', 'Old')];
        vi.mocked(api.post).mockRejectedValueOnce(networkError);
        vi.mocked(api.put).mockRejectedValueOnce(networkError);
        vi.mocked(api.delete).mockRejectedValueOnce(networkError);

        await expect(store.createType({ name: 'X', color: '#000000' })).rejects.toBe(networkError);
        await expect(store.updateType('t-1', { name: 'New' })).rejects.toBe(networkError);
        await expect(store.deleteType('t-1')).rejects.toBe(networkError);

        expect(store.types).toEqual([locationType('t-1', 'Old')]);
        expect(localStorage.length).toBe(0);
    });
});

describe('settings store writes straight through to the API', () => {
    it('fetchSettings loads the settings from the server', async () => {
        const store = useSettingsStore();
        const saved = settings({ map_tile_set: 'carto-dark' });
        vi.mocked(api.get).mockResolvedValueOnce({ data: saved });

        await store.fetchSettings();

        expect(api.get).toHaveBeenCalledWith('/api/settings');
        expect(store.settings).toEqual(saved);
        expect(localStorage.length).toBe(0);
    });

    it('updateSettings puts the change and stores the full server response', async () => {
        const store = useSettingsStore();
        const saved = settings({ show_ratings: false });
        vi.mocked(api.put).mockResolvedValueOnce({ data: saved });

        await store.updateSettings({ show_ratings: false });

        expect(api.put).toHaveBeenCalledTimes(1);
        expect(api.put).toHaveBeenCalledWith('/api/settings', { show_ratings: false });
        expect(store.settings).toEqual(saved);
        expect(localStorage.length).toBe(0);
    });

    it('updateSettings rejects on a network error and keeps the current settings', async () => {
        const store = useSettingsStore();
        const before = { ...store.settings };
        vi.mocked(api.put).mockRejectedValueOnce(networkError);

        await expect(store.updateSettings({ show_ratings: false })).rejects.toBe(networkError);

        expect(store.settings).toEqual(before);
        expect(localStorage.length).toBe(0);
    });
});
