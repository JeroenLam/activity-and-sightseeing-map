import { defineStore } from 'pinia';
import { ref } from 'vue';
import api from '@/lib/api';
import type { UserSettings } from '@/types';

/** Defaults shown until the user's settings have been loaded from the API. */
function defaultSettings(): UserSettings {
    return {
        preferred_language: 'nl',
        default_map_lat: null,
        default_map_lng: null,
        default_map_zoom: null,
        map_tile_set: 'auto',
        profile_public: false,
        location_filter: 'show-all',
        show_ratings: true,
        show_comments: true,
    };
}

/**
 * Store for the signed-in user's settings.
 *
 * Settings are read from and written straight to the API; the local copy is
 * only replaced by the server's response, so a failed save rejects and leaves
 * the current settings unchanged.
 */
export const useSettingsStore = defineStore('settings', () => {
    const settings = ref<UserSettings>(defaultSettings());
    const loading = ref(false);

    /** Load the user's settings from the server. */
    async function fetchSettings() {
        loading.value = true;
        try {
            const { data } = await api.get<UserSettings>('/api/settings');
            settings.value = data;
        } finally {
            loading.value = false;
        }
    }

    /** Save a (partial) settings update and keep the server's full response. */
    async function updateSettings(payload: Partial<UserSettings>) {
        const { data } = await api.put<UserSettings>('/api/settings', payload);
        settings.value = data;
    }

    return {
        settings,
        loading,
        fetchSettings,
        updateSettings,
    };
});
