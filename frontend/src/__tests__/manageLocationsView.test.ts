import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { i18n } from '@/i18n';
import { useUiModeStore } from '@/stores/uiMode';
import type { LocationFeature } from '@/types';

/**
 * The locations table renders rows progressively (only down to just below
 * the viewport, see useProgressiveRows), debounces the search box, and
 * sorts with precomputed keys. These tests pin that the visible result is
 * the same as before: same matches, same order, every row reachable.
 */

const collection = shallowRef<{ type: 'FeatureCollection'; features: LocationFeature[] }>({
    type: 'FeatureCollection',
    features: [],
});
vi.mock('@/stores/locations', () => ({
    useLocationsStore: () => ({
        get collection() { return collection.value; },
        loading: false,
        fetchLocations: vi.fn(async () => {}),
    }),
}));
vi.mock('@/stores/types', () => ({
    useTypesStore: () => ({ types: [], fetchTypes: vi.fn(async () => {}) }),
}));

import ManageLocationsView from '@/views/ManageLocationsView.vue';

function feature(i: number, overrides: Partial<LocationFeature['properties']> = {}): LocationFeature {
    return {
        type: 'Feature',
        id: `id-${i}`,
        geometry: { type: 'Point', coordinates: [5, 52] },
        properties: {
            name: `Place ${i}`,
            type: { id: 't', name: i % 2 ? 'Museum' : 'Park', color: '#ff0000', icon: '' },
            city: `City ${i % 7}`,
            country: 'Netherlands',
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

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const rowNames = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll('tbody tr:not(.rows-spacer)').map((row) => row.findAll('td')[1].text());

async function mountView(features: LocationFeature[]) {
    collection.value = { type: 'FeatureCollection', features };
    const wrapper = mount(ManageLocationsView, { attachTo: document.body, global: { plugins: [i18n] } });
    await flushPromises();
    return wrapper;
}

/** Let the progressive renderer catch up (happy-dom reports every row at the top). */
async function renderAll() {
    for (let i = 0; i < 40; i++) {
        await frame();
        await flushPromises();
    }
}

describe('ManageLocationsView table', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        // The view reads the interface mode (desktop in happy-dom) from a store.
        localStorage.clear();
        setActivePinia(createPinia());
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders the first rows at once and the rest progressively, with a spacer for the remainder', async () => {
        const features = Array.from({ length: 300 }, (_, i) => feature(i));
        const wrapper = await mountView(features);

        const initial = rowNames(wrapper).length;
        expect(initial).toBeLessThan(300);
        expect(initial).toBeGreaterThan(0);
        expect(wrapper.find('.rows-spacer').exists()).toBe(true);
        expect(wrapper.text()).toContain('300');

        await renderAll();
        expect(rowNames(wrapper)).toHaveLength(300);
        expect(wrapper.find('.rows-spacer').exists()).toBe(false);
        wrapper.unmount();
    });

    it('renders the mobile card list progressively too', async () => {
        useUiModeStore().setPreference('mobile');
        const features = Array.from({ length: 300 }, (_, i) => feature(i));
        const wrapper = await mountView(features);
        const cards = () => wrapper.findAll('.location-card');

        expect(wrapper.find('table').exists()).toBe(false);
        expect(cards().length).toBeLessThan(300);
        expect(cards().length).toBeGreaterThan(0);
        expect(wrapper.find('.location-cards .rows-spacer').exists()).toBe(true);

        await renderAll();
        expect(cards()).toHaveLength(300);
        expect(wrapper.find('.rows-spacer').exists()).toBe(false);
        wrapper.unmount();
    });

    it('filters on name, city, country, type and visited year once typing pauses', async () => {
        const features = [
            feature(1, { name: 'Rijksmuseum' }),
            feature(2, { city: 'Utrecht' }),
            feature(3, { years_visited: [2019, 2021] }),
            feature(4, { country: 'Belgium' }),
            feature(6, { name: 'Zoo' }),
        ];
        const wrapper = await mountView(features);
        const input = wrapper.find('.search-bar input');

        await input.setValue('RIJKS');
        expect(rowNames(wrapper)).toHaveLength(5); // not applied yet
        await new Promise((resolve) => setTimeout(resolve, 200));
        await flushPromises();
        expect(rowNames(wrapper)).toEqual(['Rijksmuseum']);

        for (const [query, expected] of [
            ['utrecht', ['Place 2']],
            ['2021', ['Place 3']],
            ['belg', ['Place 4']],
            ['park', ['Place 2', 'Place 4', 'Zoo']], // even ids are parks
            // A query never matches across two fields.
            ['netherlands' + 'museum', []],
        ] as const) {
            await input.setValue(query);
            await new Promise((resolve) => setTimeout(resolve, 200));
            await flushPromises();
            expect(rowNames(wrapper)).toEqual(expected);
        }

        // Clearing shows everything again immediately.
        await input.setValue('');
        await flushPromises();
        expect(rowNames(wrapper)).toHaveLength(5);
        wrapper.unmount();
    });

    it('sorts by visited years with unknown years first and unvisited last', async () => {
        const features = [
            feature(1, { name: 'Never' }),
            feature(2, { name: 'Late', years_visited: [2022, 2015] }),
            feature(3, { name: 'Unknown', visited_unknown_year: true }),
            feature(4, { name: 'Early', years_visited: [2001] }),
            feature(5, { name: 'Never too' }),
        ];
        const wrapper = await mountView(features);
        const yearsHeader = wrapper.findAll('th')[5];

        await yearsHeader.trigger('click');
        expect(rowNames(wrapper)).toEqual(['Unknown', 'Early', 'Late', 'Never', 'Never too']);
        await yearsHeader.trigger('click');
        expect(rowNames(wrapper).slice(0, 3)).toEqual(['Never', 'Never too', 'Late']);
        wrapper.unmount();
    });

    it('sorts names like localeCompare', async () => {
        const names = ['b', 'Á', 'a', 'B', 'ä', '10', '9'];
        const wrapper = await mountView(names.map((name, i) => feature(i, { name })));
        expect(rowNames(wrapper)).toEqual([...names].sort((x, y) => x.localeCompare(y)));
        wrapper.unmount();
    });
});
