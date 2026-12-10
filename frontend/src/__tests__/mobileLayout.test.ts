import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createRouter, createWebHistory, type Router } from 'vue-router';
import { defineComponent, h, type Component } from 'vue';
import type { LocationFeature } from '@/types';

/**
 * Key components render their mobile variant when the interface mode is
 * mobile (<html data-ui="mobile">) and their desktop variant otherwise.
 */

const FEATURES: LocationFeature[] = [
    {
        type: 'Feature',
        id: 'loc-1',
        geometry: { type: 'Point', coordinates: [4.9, 52.37] },
        properties: {
            name: 'Rijksmuseum',
            type: { id: 'type-1', name: 'Museum', color: '#ff0000', icon: null } as never,
            city: 'Amsterdam',
            country: 'NL',
            address: null,
            link: null,
            years_visited: [2023],
            visited_unknown_year: false,
            rating: 4,
            comments: null,
            tags: [],
            created_at: null,
            updated_at: null,
        },
    },
];

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn((url: string) => {
            if (url.startsWith('/api/locations')) {
                return Promise.resolve({ data: { type: 'FeatureCollection', features: FEATURES } });
            }
            if (url.startsWith('/api/types')) return Promise.resolve({ data: [] });
            if (url.startsWith('/api/settings')) {
                return Promise.resolve({
                    data: {
                        preferred_language: 'en',
                        default_map_lat: null,
                        default_map_lng: null,
                        default_map_zoom: null,
                        map_tile_set: 'auto',
                        profile_public: false,
                        location_filter: 'show-all',
                        show_ratings: true,
                        show_comments: true,
                    },
                });
            }
            return Promise.resolve({ data: {} });
        }),
        post: vi.fn().mockResolvedValue({ data: {} }),
        put: vi.fn().mockResolvedValue({ data: {} }),
        delete: vi.fn().mockResolvedValue({ data: {} }),
    },
    isOfflineErrorLike: () => false,
}));

// ProfileView draws a Leaflet map picker; a tiny fake map keeps the test DOM-light.
vi.mock('leaflet', async (importOriginal) => {
    const actual = (await importOriginal<{ default: Record<string, unknown> }>()).default;
    const fakeMap = {
        setView() { return fakeMap; },
        on() { return fakeMap; },
        addLayer() { return fakeMap; },
        removeLayer() { return fakeMap; },
        getCenter: () => ({ lat: 52, lng: 5 }),
        getZoom: () => 7,
    };
    const tileLayer = () => ({ addTo: () => ({}) });
    // Map styles are added as a group of tile layers (see lib/mapTiles).
    const layerGroup = () => ({ addTo: () => ({}) });
    return { default: { ...actual, map: () => fakeMap, tileLayer, layerGroup } };
});

import AppHeader from '@/components/layout/AppHeader.vue';
import MobileTabBar from '@/components/layout/MobileTabBar.vue';
import ManageLocationsView from '@/views/ManageLocationsView.vue';
import MapView from '@/views/MapView.vue';
import ProfileView from '@/views/ProfileView.vue';
import { useAuthStore } from '@/stores/auth';
import { UI_MODE_STORAGE_KEY, useUiModeStore } from '@/stores/uiMode';
import { i18n } from '@/i18n';

const Stub = defineComponent({ render: () => h('div') });

function makeRouter(): Router {
    return createRouter({
        history: createWebHistory(),
        routes: ['/', '/add', '/locations', '/types', '/stats', '/import', '/profile', '/auth']
            .map((path) => ({ path, component: Stub })),
    });
}

let pinia: Pinia;
let router: Router;

async function setup(mode: 'mobile' | 'desktop', path = '/') {
    localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
    pinia = createPinia();
    setActivePinia(pinia);
    useUiModeStore();
    const auth = useAuthStore();
    auth.user = {
        id: 'u1',
        email: 'test@example.com',
        display_name: 'Tester',
        preferred_language: 'en',
        oauth_providers: [],
    };
    router = makeRouter();
    await router.push(path);
    await router.isReady();
}

function mountWithPlugins(component: Parameters<typeof mount>[0], stubs: Record<string, Component> = {}) {
    return mount(component, { global: { plugins: [pinia, router, i18n], stubs } });
}

beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-ui');
});

afterEach(() => {
    useUiModeStore().dispose();
});

describe('root attribute', () => {
    it('reflects the stored interface preference', async () => {
        await setup('mobile');
        expect(document.documentElement.getAttribute('data-ui')).toBe('mobile');
        useUiModeStore().setPreference('desktop');
        await flushPromises();
        expect(document.documentElement.getAttribute('data-ui')).toBe('desktop');
    });
});

describe('AppHeader', () => {
    it('shows a menu toggle that opens and closes the navigation on mobile', async () => {
        await setup('mobile');
        const wrapper = mountWithPlugins(AppHeader);
        const toggle = wrapper.get('button.menu-toggle');
        const nav = wrapper.get('nav.nav-main');

        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(nav.classes()).not.toContain('open');

        await toggle.trigger('click');
        expect(nav.classes()).toContain('open');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(wrapper.find('.menu-backdrop').exists()).toBe(true);

        // Navigating closes the menu.
        await router.push('/stats');
        await flushPromises();
        expect(nav.classes()).not.toContain('open');
    });

    it('has no menu toggle on desktop', async () => {
        await setup('desktop');
        const wrapper = mountWithPlugins(AppHeader);
        expect(wrapper.find('button.menu-toggle').exists()).toBe(false);
        expect(wrapper.findAll('nav.nav-main .nav-link').length).toBe(6);
    });
});

describe('MobileTabBar', () => {
    it('renders the primary tabs and marks the current one active', async () => {
        await setup('mobile', '/stats');
        const wrapper = mountWithPlugins(MobileTabBar);
        const tabs = wrapper.findAll('a.tab');

        expect(tabs.map((tab) => tab.attributes('href'))).toEqual(['/', '/add', '/locations', '/stats', '/profile']);
        expect(wrapper.find('a.tab.active').attributes('href')).toBe('/stats');
    });
});

describe('ManageLocationsView', () => {
    it('renders locations as cards on mobile', async () => {
        await setup('mobile', '/locations');
        const wrapper = mountWithPlugins(ManageLocationsView);
        await flushPromises();

        expect(wrapper.find('table').exists()).toBe(false);
        const cards = wrapper.findAll('.location-card');
        expect(cards).toHaveLength(1);
        expect(cards[0].text()).toContain('Rijksmuseum');
        expect(cards[0].text()).toContain('Amsterdam, NL');
        expect(wrapper.find('.mobile-list-controls select').exists()).toBe(true);
    });

    it('renders a table on desktop', async () => {
        await setup('desktop', '/locations');
        const wrapper = mountWithPlugins(ManageLocationsView);
        await flushPromises();

        expect(wrapper.find('table').exists()).toBe(true);
        expect(wrapper.find('.location-cards').exists()).toBe(false);
    });
});

describe('MapView', () => {
    const stubs = { MapContainer: Stub, VisibleLocationList: Stub };

    it('shows the filters as a collapsible bottom sheet on mobile', async () => {
        await setup('mobile');
        const wrapper = mountWithPlugins(MapView, stubs);
        await flushPromises();

        const handle = wrapper.get('button.sheet-handle');
        const body = wrapper.get('#map-sheet-body');
        expect(wrapper.find('.sidebar-header').exists()).toBe(false);
        expect(body.attributes('style')).toContain('display: none');

        await handle.trigger('click');
        expect(wrapper.get('aside.sidebar').classes()).toContain('sheet-open');
        expect(handle.attributes('aria-expanded')).toBe('true');
        expect(body.attributes('style') ?? '').not.toContain('display: none');
    });

    it('shows the regular sidebar on desktop', async () => {
        await setup('desktop');
        const wrapper = mountWithPlugins(MapView, stubs);
        await flushPromises();

        expect(wrapper.find('button.sheet-handle').exists()).toBe(false);
        expect(wrapper.find('.sidebar-header').exists()).toBe(true);
        expect(wrapper.get('#map-sheet-body').attributes('style') ?? '').not.toContain('display: none');
    });
});

describe('ProfileView interface setting', () => {
    it('switches and persists the interface mode', async () => {
        localStorage.setItem(UI_MODE_STORAGE_KEY, 'auto');
        await setup('desktop', '/profile');
        useUiModeStore().setPreference('auto');
        const wrapper = mountWithPlugins(ProfileView);
        await flushPromises();

        const options = wrapper.findAll('.ui-mode-option input[type="radio"]');
        expect(options.map((o) => (o.element as HTMLInputElement).value)).toEqual(['auto', 'mobile', 'desktop']);
        expect((options[0].element as HTMLInputElement).checked).toBe(true);

        await options[1].setValue(true);
        await flushPromises();

        expect(useUiModeStore().preference).toBe('mobile');
        expect(localStorage.getItem(UI_MODE_STORAGE_KEY)).toBe('mobile');
        expect(document.documentElement.getAttribute('data-ui')).toBe('mobile');
        expect(wrapper.find('.ui-mode-option.active').text()).toBe('Mobile');
    });
});
