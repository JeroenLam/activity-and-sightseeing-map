<template>
  <div class="map-page">
    <!-- Sidebar (desktop) / bottom sheet over the full-screen map (mobile) -->
    <aside class="sidebar" :class="{ 'sheet-open': sheetOpen }">
      <div class="sidebar-content">
        <button
          v-if="isMobile"
          type="button"
          class="sheet-handle"
          :aria-expanded="sheetOpen"
          aria-controls="map-sheet-body"
          :aria-label="sheetOpen ? t('map.collapsePanel') : t('map.expandPanel')"
          @click="sheetOpen = !sheetOpen"
        >
          <span class="sheet-grip" aria-hidden="true"></span>
          <span class="sheet-handle-row">
            <span class="sidebar-title">{{ t('map.filters') }}</span>
            <span class="sheet-summary">{{ t('map.visibleLocations') }}: {{ visibleLocations.length }}</span>
            <span class="sheet-chevron" aria-hidden="true">{{ sheetOpen ? '▾' : '▴' }}</span>
          </span>
        </button>
        <div v-else class="sidebar-header">
          <span class="sidebar-title">{{ t('map.filters') }}</span>
        </div>

        <!-- `display: contents` on desktop, the sheet's scrollable body on mobile -->
        <div id="map-sheet-body" v-show="!isMobile || sheetOpen" class="sheet-body">
          <!-- Progress -->
          <div class="progress-section">
            <div class="progress-bar">
              <div class="progress-fill" :style="{ width: visitedPct + '%' }"></div>
            </div>
            <span class="progress-text">{{ t('progress.visited', { pct: visitedPct }) }}</span>
          </div>

          <!-- Filter panel -->
          <FilterPanel
            v-model:yearFrom="yearFrom"
            v-model:yearTo="yearTo"
            v-model:viewMode="viewMode"
            v-model:markerSize="markerSize"
            v-model:visitedOpacity="visitedOpacity"
            v-model:unvisitedOpacity="unvisitedOpacity"
          />

          <!-- Legend (type filter integrated) -->
          <div class="legend">
            <div
              v-for="lt in sortedTypes"
              :key="lt.id"
              class="legend-item"
              :class="{ disabled: disabledTypes.has(lt.id) }"
              @click="toggleType(lt.id)"
            >
              <span class="legend-dot" :style="{ background: lt.color, opacity: disabledTypes.has(lt.id) ? 0.3 : 1 }"></span>
              <span class="legend-label">{{ lt.name }}</span>
              <span class="legend-count">{{ typeCount(lt.id) }}</span>
            </div>
          </div>

          <!-- Visible locations -->
          <div class="visible-section">
            <h4>{{ t('map.visibleLocations') }} ({{ visibleLocations.length }})</h4>
            <VisibleLocationList
              v-if="visibleLocations.length"
              :features="sortedVisibleLocations"
              :row-height="isMobile ? MOBILE_ROW_HEIGHT : undefined"
              @select="panTo"
            />
            <p v-else class="text-secondary">{{ t('map.noVisibleLocations') }}</p>
          </div>
        </div>
      </div>
    </aside>

    <!-- Map -->
    <div class="map-area">
      <MapContainer
        ref="mapRef"
        :features="filteredFeatures"
        :marker-size="markerSize"
        :visited-opacity="visitedOpacity"
        :unvisited-opacity="unvisitedOpacity"
        :initial-lat="settingsStore.settings.default_map_lat ?? undefined"
        :initial-lng="settingsStore.settings.default_map_lng ?? undefined"
        :initial-zoom="settingsStore.settings.default_map_zoom ?? undefined"
        @bounds-change="onBoundsChange"
        @edit="openEdit"
        @add-year="onAddYear"
      />
    </div>

    <!-- Edit dialog -->
    <div v-if="editing" class="overlay" @click.self="editing = null">
      <div class="dialog" style="max-width: 600px">
        <h3>{{ t('manage.editTitle') }}</h3>
        <div class="form-grid">
          <div class="field">
            <label>{{ t('location.name') }}</label>
            <input v-model="editForm.name" />
          </div>
          <div class="field">
            <label>{{ t('location.type') }}</label>
            <select v-model="editForm.type_id">
              <option value="">—</option>
              <option v-for="lt in typesStore.types" :key="lt.id" :value="lt.id">{{ lt.name }}</option>
            </select>
          </div>
          <div class="field">
            <label>{{ t('location.city') }}</label>
            <input v-model="editForm.city" />
          </div>
          <div class="field">
            <label>{{ t('location.country') }}</label>
            <input v-model="editForm.country" />
          </div>
        </div>
        <div class="field">
          <label>{{ t('location.link') }}</label>
          <input v-model="editForm.link" type="url" />
        </div>
        <div class="field">
          <label>{{ t('location.rating') }}</label>
          <div class="star-rating">
            <button v-for="star in 5" :key="star" type="button" class="star-btn" :class="{ active: editForm.rating !== null && star <= editForm.rating }" @click="editForm.rating = star">★</button>
            <button v-if="editForm.rating !== null" type="button" class="clear-rating" @click="editForm.rating = null">×</button>
          </div>
        </div>
        <div class="field">
          <label>{{ t('location.note') }}</label>
          <textarea v-model="editForm.comments" rows="2"></textarea>
        </div>
        <div class="field">
          <label>{{ t('location.visitedYears') }}</label>
          <div class="year-chips">
            <span v-for="(year, i) in editForm.years_visited" :key="i" class="year-chip">
              {{ year }} <button type="button" @click="editForm.years_visited.splice(i, 1)">×</button>
            </span>
            <div class="add-year-inline">
              <input v-model.number="newYear" type="number" min="1900" :max="currentYear" class="year-input" />
              <button type="button" class="btn btn-small" @click="addEditYear">+</button>
            </div>
          </div>
          <label class="checkbox-label">
            <input type="checkbox" v-model="editForm.visited_unknown_year" />
            {{ t('location.visitedUnknownYear') }}
          </label>
        </div>
        <div class="dialog-actions">
          <button class="btn" @click="editing = null">{{ t('location.cancel') }}</button>
          <button class="btn btn-primary" @click="saveEdit" :disabled="saving">{{ t('location.save') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLocationsStore } from '@/stores/locations';
import { useTypesStore } from '@/stores/types';
import { useSettingsStore } from '@/stores/settings';
import FilterPanel from '@/components/map/FilterPanel.vue';
import MapContainer from '@/components/map/MapContainer.vue';
import VisibleLocationList from '@/components/map/VisibleLocationList.vue';
import { useUiMode } from '@/composables/useUiMode';
import type { LocationFeature } from '@/types';

const { t } = useI18n();
const { isMobile } = useUiMode();

/** Mobile interface: whether the filters/visible-locations bottom sheet is expanded. */
const sheetOpen = ref(false);
/** Touch-sized row height for the visible-locations list in the mobile sheet. */
const MOBILE_ROW_HEIGHT = 44;
const locationsStore = useLocationsStore();
const typesStore = useTypesStore();
const settingsStore = useSettingsStore();

const STORAGE_KEY = 'map-filter-state';

function loadFilterState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

const saved = loadFilterState();

const yearFrom = ref<number | undefined>(saved?.yearFrom ?? undefined);
const yearTo = ref<number | undefined>(saved?.yearTo ?? undefined);
const viewMode = ref<'all' | 'visited' | 'unvisited'>(saved?.viewMode ?? 'all');
const disabledTypes = ref<Set<string>>(new Set(saved?.disabledTypes ?? []));
const markerSize = ref(saved?.markerSize ?? 20);
const visitedOpacity = ref(saved?.visitedOpacity ?? 1);
const unvisitedOpacity = ref(saved?.unvisitedOpacity ?? 1);
const mapRef = ref<InstanceType<typeof MapContainer>>();
// Shallow: the features come from the (shallow, immutable) locations store;
// a deep ref would wrap every one of them in a reactive Proxy again.
const visibleLocations = shallowRef<LocationFeature[]>([]);
const currentYear = new Date().getFullYear();
const newYear = ref(currentYear);

// One shared collator: `Intl.Collator#compare` is much faster than calling
// `String#localeCompare` (which sets up locale data per call) when sorting
// thousands of names, and gives the same ordering.
const nameCollator = new Intl.Collator();

const sortedTypes = computed(() =>
  [...typesStore.types].sort((a, b) => nameCollator.compare(a.name, b.name))
);

const sortedVisibleLocations = computed(() =>
  [...visibleLocations.value].sort((a, b) => nameCollator.compare(a.properties.name, b.properties.name))
);

// Edit state
const editing = ref<LocationFeature | null>(null);
const saving = ref(false);
const editForm = reactive({
  name: '',
  type_id: '',
  city: '',
  country: '',
  link: '',
  rating: null as number | null,
  comments: '',
  years_visited: [] as number[],
  visited_unknown_year: false,
});

const features = computed(() => locationsStore.collection?.features ?? []);

const filteredFeatures = computed(() => {
  return features.value.filter((f) => {
    const props = f.properties;
    const yearsVisited = props.years_visited ?? [];
    const visited = yearsVisited.length > 0 || props.visited_unknown_year;
    if (viewMode.value === 'visited' && !visited) return false;
    if (viewMode.value === 'unvisited' && visited) return false;
    if (props.type && disabledTypes.value.has(props.type.id)) return false;
    if (yearFrom.value && yearsVisited.length) {
      if (Math.max(...yearsVisited) < yearFrom.value) return false;
    }
    if (yearTo.value && yearsVisited.length) {
      if (Math.min(...yearsVisited) > yearTo.value) return false;
    }
    return true;
  });
});

const visitedPct = computed(() => {
  const total = features.value.length;
  if (!total) return 0;
  const visited = features.value.filter(
    (f) => (f.properties.years_visited ?? []).length > 0 || f.properties.visited_unknown_year
  ).length;
  return Math.round((visited / total) * 100);
});

/**
 * Number of locations per type id, computed in one pass over all features.
 * The legend previously filtered the whole list once per type on every
 * render (types x locations work, repeated on each filter toggle).
 */
const countsByType = computed(() => {
  const counts = new Map<string, number>();
  for (const f of features.value) {
    const typeId = f.properties.type?.id;
    if (typeId) counts.set(typeId, (counts.get(typeId) ?? 0) + 1);
  }
  return counts;
});

function typeCount(typeId: string): number {
  return countsByType.value.get(typeId) ?? 0;
}

function toggleType(typeId: string) {
  const s = new Set(disabledTypes.value);
  if (s.has(typeId)) s.delete(typeId);
  else s.add(typeId);
  disabledTypes.value = s;
}

function onBoundsChange(visible: LocationFeature[]) {
  visibleLocations.value = visible;
}

function panTo(f: LocationFeature) {
  // On mobile the sheet covers much of the map: fold it so the location is visible.
  if (isMobile.value) sheetOpen.value = false;
  mapRef.value?.panTo(f);
}

function openEdit(f: LocationFeature) {
  editing.value = f;
  editForm.name = f.properties.name;
  editForm.type_id = f.properties.type?.id || '';
  editForm.city = f.properties.city;
  editForm.country = f.properties.country;
  editForm.link = f.properties.link || '';
  editForm.rating = f.properties.rating;
  editForm.comments = f.properties.comments || '';
  editForm.years_visited = [...f.properties.years_visited];
  editForm.visited_unknown_year = f.properties.visited_unknown_year;
  newYear.value = currentYear;
}

function addEditYear() {
  if (newYear.value && !editForm.years_visited.includes(newYear.value)) {
    editForm.years_visited.push(newYear.value);
    editForm.years_visited.sort((a, b) => a - b);
  }
}

async function saveEdit() {
  if (!editing.value?.id) return;
  saving.value = true;
  try {
    await locationsStore.updateLocation(editing.value.id, {
      type: 'Feature',
      geometry: editing.value.geometry,
      properties: {
        name: editForm.name,
        type_id: editForm.type_id || null,
        city: editForm.city,
        country: editForm.country,
        link: editForm.link || null,
        rating: editForm.rating,
        comments: editForm.comments || null,
        years_visited: editForm.years_visited,
        visited_unknown_year: editForm.visited_unknown_year,
      },
    });
    editing.value = null;
  } finally {
    saving.value = false;
  }
}

/**
 * Handler for the popup's quick "📅 <current year>" button on unvisited
 * locations. Sends a minimal update containing only `years_visited`; the
 * store replaces the cached feature with the server response, which (since
 * the backend now refreshes relationships before responding) already
 * contains the new year, so the marker flips to "visited" after one click.
 */
async function onAddYear(f: LocationFeature) {
  if (!f.id) return;
  const years = [...(f.properties.years_visited ?? [])];
  if (!years.includes(currentYear)) {
    years.push(currentYear);
    years.sort((a, b) => a - b);
  }
  await locationsStore.updateLocation(f.id, {
    type: 'Feature',
    properties: { years_visited: years },
  });
}

watch(
  [yearFrom, yearTo, viewMode, disabledTypes, markerSize, visitedOpacity, unvisitedOpacity],
  () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      yearFrom: yearFrom.value,
      yearTo: yearTo.value,
      viewMode: viewMode.value,
      disabledTypes: [...disabledTypes.value],
      markerSize: markerSize.value,
      visitedOpacity: visitedOpacity.value,
      unvisitedOpacity: unvisitedOpacity.value,
    }));
  },
  { deep: true }
);

onMounted(async () => {
  await Promise.all([locationsStore.fetchLocations(), typesStore.fetchTypes(), settingsStore.fetchSettings()]);
});
</script>

<style scoped>
.map-page {
  display: flex;
  height: calc(100vh - var(--header-height));
  width: 100%;
  min-width: 0;
  overflow: hidden;
}

.sidebar {
  position: relative;
  width: 300px;
  min-width: 300px;
  background: var(--color-surface);
  border-right: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--color-border);
  margin-bottom: 0.5rem;
}

.sidebar-title {
  font-weight: 600;
  font-size: 0.95rem;
}

/* Desktop: transparent wrapper, its children lay out in .sidebar-content. */
.sheet-body {
  display: contents;
}

.sidebar-content {
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  height: 100%;
  overflow: hidden;
}

.progress-section {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.progress-bar {
  height: 6px;
  background: var(--color-border);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--color-primary);
  border-radius: 3px;
  transition: width 0.3s;
}

.progress-text {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
}

.legend {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0.2rem 0.4rem;
  border-radius: 4px;
  user-select: none;
  transition: opacity 0.15s;
}

.legend-item:hover {
  background: var(--color-bg);
}

.legend-item.disabled {
  opacity: 0.45;
  text-decoration: line-through;
}

.legend-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.legend-label {
  flex: 1;
}

.legend-count {
  color: var(--color-text-secondary);
  font-size: 0.75rem;
}

.visible-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.visible-section h4 {
  font-size: 0.8rem;
  margin-bottom: 0.4rem;
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.map-area {
  flex: 1;
  position: relative;
  min-width: 0;
}

/* Edit dialog extras */
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}

.star-rating {
  display: flex;
  align-items: center;
  gap: 0.2rem;
}

.star-btn {
  background: none;
  border: none;
  font-size: 1.4rem;
  color: #ccc;
  cursor: pointer;
  padding: 0;
}

.star-btn.active {
  color: #f5a623;
}

.clear-rating {
  background: none;
  border: none;
  font-size: 1.1rem;
  cursor: pointer;
  color: var(--color-text-secondary);
  margin-left: 0.4rem;
}

.year-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  align-items: center;
}

.year-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.15rem 0.4rem;
  background: var(--color-primary-light);
  color: var(--color-primary);
  border-radius: 10px;
  font-size: 0.75rem;
}

.year-chip button {
  background: none;
  border: none;
  color: var(--color-primary);
  cursor: pointer;
  font-size: 0.9rem;
  padding: 0;
}

.add-year-inline {
  display: flex;
  gap: 0.25rem;
  align-items: center;
}

.year-input {
  width: 70px;
  padding: 0.2rem 0.4rem;
  font-size: 0.8rem;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
  margin-top: 0.25rem;
}

.checkbox-label input {
  width: auto;
}

/* Mobile interface (see stores/uiMode.ts): <html data-ui="mobile">. */
[data-ui="mobile"] .form-grid {
  grid-template-columns: 1fr;
}

/* Full-screen map: fill whatever #app leaves between the header (and any
   banners) and the bottom tab bar; #app is a viewport-tall flex column. */
[data-ui="mobile"] .map-page {
  --sheet-peek: 64px;
  position: relative;
  display: block;
  flex: 1 1 auto;
  height: auto;
  /* Small enough for phones in landscape (~340px tall viewport). */
  min-height: 180px;
}

/* The sheet handle already says "Filters". */
[data-ui="mobile"] .sheet-body :deep(.filter-panel > h4) {
  display: none;
}

[data-ui="mobile"] .map-area {
  position: absolute;
  inset: 0;
  /* Contain Leaflet's z-indexes so the sheet and dialogs stack above the map. */
  isolation: isolate;
}

/* Keep the attribution / bottom controls above the folded sheet. */
[data-ui="mobile"] .map-area :deep(.leaflet-bottom) {
  bottom: var(--sheet-peek);
}

/* Sidebar becomes a bottom sheet: folded to its handle, expandable to 75%. */
[data-ui="mobile"] .sidebar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  width: auto;
  min-width: 0;
  max-height: 75%;
  border-right: none;
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.18);
}

[data-ui="mobile"] .sidebar-content {
  padding: 0;
  gap: 0;
  height: auto;
  min-height: 0;
}

[data-ui="mobile"] .sheet-handle {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.35rem;
  width: 100%;
  min-height: var(--sheet-peek);
  padding: 0.5rem 1rem 0.75rem;
  border: none;
  background: none;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
  flex-shrink: 0;
  -webkit-tap-highlight-color: transparent;
}

[data-ui="mobile"] .sheet-grip {
  align-self: center;
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: var(--color-border);
}

[data-ui="mobile"] .sheet-handle-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

[data-ui="mobile"] .sheet-summary {
  flex: 1;
  text-align: right;
  font-size: 0.85rem;
  color: var(--color-text-secondary);
}

[data-ui="mobile"] .sheet-chevron {
  font-size: 1.1rem;
  color: var(--color-text-secondary);
}

[data-ui="mobile"] .sheet-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 1rem 1rem;
  border-top: 1px solid var(--color-border);
}

[data-ui="mobile"] .progress-section {
  padding-top: 0.75rem;
}

/* Legend as wrapping, touch-sized chips. */
[data-ui="mobile"] .legend {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 0.4rem;
}

[data-ui="mobile"] .legend-item {
  min-height: 44px;
  padding: 0 0.75rem;
  font-size: 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: 22px;
}

[data-ui="mobile"] .legend-label {
  flex: none;
}

/* The windowed list needs a definite height to scroll within. */
[data-ui="mobile"] .visible-section {
  flex: none;
  height: min(360px, 45dvh);
}

/* Edit dialog: touch-sized rating stars and year chips. */
[data-ui="mobile"] .star-btn { min-width: 44px; min-height: 44px; font-size: 1.6rem; }
[data-ui="mobile"] .clear-rating,
[data-ui="mobile"] .year-chip button { min-width: 44px; min-height: 44px; }
[data-ui="mobile"] .year-chip { padding: 0 0 0 0.6rem; font-size: 0.85rem; border-radius: 22px; }
[data-ui="mobile"] .year-input { width: 96px; }
[data-ui="mobile"] .checkbox-label { min-height: 44px; font-size: 0.9rem; }
</style>
