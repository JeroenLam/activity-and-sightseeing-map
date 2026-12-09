import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';
import api from '@/lib/api';
import type {
    BulkLocationUpdateProperties,
    LocationFeature,
    LocationFeatureCollection,
    LocationCreateFeature,
    LocationUpdateFeature,
    CsvPreview,
    ImportResult,
} from '@/types';

/**
 * Store for the signed-in user's locations.
 *
 * The app assumes it is always online: every mutation is sent straight to the
 * API and the in-memory collection is only updated from the server's
 * response. Nothing is cached in browser storage and nothing is queued, so a
 * failed request rejects and leaves the collection unchanged.
 */
export const useLocationsStore = defineStore('locations', () => {
    /**
     * The user's locations.
     *
     * A `shallowRef` on purpose: with a deep `ref`, Vue wraps every feature
     * and every nested property in a reactive Proxy, so each read in the map's
     * filters, marker rendering and lists went through a tracking `get` trap
     * (the single largest cost when toggling a map filter with thousands of
     * locations). Features are treated as immutable instead: every change
     * below assigns a new collection object with a new `features` array,
     * which is what triggers dependents. Never mutate the array or a feature
     * in place; use {@link replaceFeatures}.
     */
    const collection = shallowRef<LocationFeatureCollection>({ type: 'FeatureCollection', features: [] });
    const loading = ref(false);

    /** Replace the whole in-memory collection (e.g. with a server response). */
    function setCollection(nextCollection: LocationFeatureCollection) {
        collection.value = nextCollection;
    }

    /** Publish a new features array, triggering dependents. */
    function replaceFeatures(features: LocationFeature[]) {
        setCollection({ ...collection.value, features });
    }

    /** Replace the feature at `idx` with `feature`, immutably. */
    function replaceFeatureAt(idx: number, feature: LocationFeature) {
        const features = collection.value.features.slice();
        features[idx] = feature;
        replaceFeatures(features);
    }

    async function fetchLocations(params?: {
        year_from?: number;
        year_to?: number;
        unvisited?: boolean;
        type_id?: string;
    }) {
        loading.value = true;
        try {
            const { data } = await api.get<LocationFeatureCollection>('/api/locations', { params });
            setCollection(data);
        } finally {
            loading.value = false;
        }
    }

    /** Create a location on the server and append the saved feature. */
    async function createLocation(feature: LocationCreateFeature): Promise<LocationFeature> {
        const { data } = await api.post<LocationFeature>('/api/locations', feature);
        replaceFeatures([...collection.value.features, data]);
        return data;
    }

    /**
     * Update a location on the server. The response is the source of truth
     * for the saved state (it includes the refreshed visit years and type),
     * so it replaces the cached feature as-is.
     */
    async function updateLocation(id: string, feature: LocationUpdateFeature): Promise<LocationFeature> {
        const { data } = await api.put<LocationFeature>(`/api/locations/${id}`, feature);
        const idx = collection.value.features.findIndex((f) => f.id === id);
        if (idx !== -1) replaceFeatureAt(idx, data);
        return data;
    }

    async function bulkUpdateLocations(ids: string[], properties: BulkLocationUpdateProperties): Promise<LocationFeature[]> {
        const { data } = await api.post<LocationFeature[]>('/api/locations/bulk-update', {
            location_ids: ids,
            properties,
        });
        const updatedById = new Map(data.map((feature) => [feature.id, feature]));
        replaceFeatures(
            collection.value.features.map((feature) => {
                if (!feature.id) return feature;
                return updatedById.get(feature.id) ?? feature;
            }),
        );
        return data;
    }

    /** Delete a location on the server, then drop it from the collection. */
    async function deleteLocation(id: string) {
        await api.delete(`/api/locations/${id}`);
        replaceFeatures(collection.value.features.filter((f) => f.id !== id));
    }

    async function geocodeLocation(id: string): Promise<LocationFeature> {
        const { data } = await api.post<LocationFeature>(`/api/locations/${id}/geocode`);
        const idx = collection.value.features.findIndex((f) => f.id === id);
        if (idx !== -1) replaceFeatureAt(idx, data);
        return data;
    }

    async function previewCsv(csv: string): Promise<CsvPreview> {
        const { data } = await api.post<CsvPreview>('/api/locations/import/preview', { csv });
        return data;
    }

    async function importCsv(csv: string, columnMap?: Record<string, string>): Promise<ImportResult> {
        const { data } = await api.post<ImportResult>('/api/locations/import', { csv, column_map: columnMap });
        return data;
    }

    async function importGeojson(geojson: LocationFeatureCollection): Promise<ImportResult> {
        const { data } = await api.post<ImportResult>('/api/locations/import/geojson', geojson);
        return data;
    }

    async function exportGeojson(): Promise<LocationFeatureCollection> {
        const { data } = await api.get<LocationFeatureCollection>('/api/locations/export/geojson');
        return data;
    }

    async function deleteAll() {
        const ids = collection.value.features.map((f) => f.id).filter(Boolean);
        for (const id of ids) {
            await api.delete(`/api/locations/${id}`);
        }
        replaceFeatures([]);
    }

    return {
        collection,
        loading,
        fetchLocations,
        createLocation,
        updateLocation,
        bulkUpdateLocations,
        deleteLocation,
        geocodeLocation,
        previewCsv,
        importCsv,
        importGeojson,
        exportGeojson,
        deleteAll,
        setCollection,
    };
});
