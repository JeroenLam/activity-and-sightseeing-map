import { defineStore } from 'pinia';
import { ref } from 'vue';
import api from '@/lib/api';
import type { LocationType } from '@/types';

/**
 * Store for the signed-in user's location types.
 *
 * Every change is written straight through to the API; the in-memory list is
 * only updated from the server's response, so a failed request rejects and
 * leaves the list unchanged.
 */
export const useTypesStore = defineStore('types', () => {
    const types = ref<LocationType[]>([]);
    const loading = ref(false);

    /** Load all types from the server. */
    async function fetchTypes() {
        loading.value = true;
        try {
            const { data } = await api.get<LocationType[]>('/api/types');
            types.value = data;
        } finally {
            loading.value = false;
        }
    }

    /** Create a type on the server and append the saved type. */
    async function createType(payload: { name: string; color: string; icon?: string }): Promise<LocationType> {
        const { data } = await api.post<LocationType>('/api/types', payload);
        types.value.push(data);
        return data;
    }

    /** Update a type on the server and replace the cached copy with the response. */
    async function updateType(id: string, payload: { name?: string; color?: string; icon?: string }): Promise<LocationType> {
        const { data } = await api.put<LocationType>(`/api/types/${id}`, payload);
        const idx = types.value.findIndex((t) => t.id === id);
        if (idx !== -1) types.value[idx] = data;
        return data;
    }

    /** Delete a type on the server, then drop it from the list. */
    async function deleteType(id: string) {
        await api.delete(`/api/types/${id}`);
        types.value = types.value.filter((t) => t.id !== id);
    }

    /** Delete every type, one request per type. */
    async function deleteAll() {
        for (const t of [...types.value]) {
            await api.delete(`/api/types/${t.id}`);
        }
        types.value = [];
    }

    return {
        types,
        loading,
        fetchTypes,
        createType,
        updateType,
        deleteType,
        deleteAll,
    };
});
