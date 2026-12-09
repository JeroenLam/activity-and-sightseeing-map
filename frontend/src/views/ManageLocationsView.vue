<template>
  <div class="page-container">
    <div class="page-header">
      <h2>{{ t('manage.title') }}</h2>
      <div class="header-actions">
        <button class="btn" @click="exportCsv">{{ t('manage.export') }}</button>
      </div>
    </div>

    <!-- Geocode failed banner -->
    <div v-if="failedLocations.length" class="geocode-banner">
      <span>⚠️ {{ t('manage.geocodeFailed', { count: failedLocations.length }) }}</span>
      <button class="btn btn-small" @click="retryAllGeocode" :disabled="retryingAll">
        {{ retryingAll ? t('manage.retrying') : t('manage.retryAll') }}
      </button>
    </div>

    <p v-if="locationsStore.loading" class="text-secondary">{{ t('common.loading') }}</p>
    <p v-else-if="!features.length" class="text-secondary">{{ t('manage.empty') }}</p>

    <template v-else>
      <!-- Search -->
      <div class="search-bar">
        <input v-model="searchInput" type="text" :placeholder="t('manage.searchPlaceholder')" />
        <span class="search-count">{{ t('manage.showing', { shown: sortedLocations.length, total: features.length }) }}</span>
      </div>

      <div v-if="selectedCount" class="bulk-toolbar">
        <span>{{ t('manage.selectedCount', { count: selectedCount }) }}</span>
        <div class="bulk-toolbar-actions">
          <button class="btn btn-small" @click="bulkEditing = true">{{ t('manage.bulkEdit') }}</button>
          <button class="btn btn-small" @click="clearSelection">{{ t('manage.clearSelection') }}</button>
        </div>
      </div>

      <!-- Table (desktop interface) -->
      <div v-if="!isMobile" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  :checked="allVisibleSelected"
                  :disabled="!visibleSelectableIds.length"
                  @change="toggleSelectAllVisible"
                />
              </th>
              <th @click="setSort('name')">{{ t('location.name') }} {{ sortIcon('name') }}</th>
              <th @click="setSort('type')">{{ t('location.type') }} {{ sortIcon('type') }}</th>
              <th @click="setSort('city')" class="hide-mobile">{{ t('location.city') }} {{ sortIcon('city') }}</th>
              <th @click="setSort('country')" class="hide-mobile">{{ t('location.country') }} {{ sortIcon('country') }}</th>
              <th @click="setSort('years')">{{ t('location.visitedYears') }} {{ sortIcon('years') }}</th>
              <th @click="setSort('rating')" class="hide-mobile">{{ t('location.rating') }} {{ sortIcon('rating') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(f, idx) in renderedLocations" :key="f.id ?? idx" :class="{ 'row-failed': isGeocodeFailed(f) }">
              <td>
                <input
                  type="checkbox"
                  :checked="isSelected(f.id)"
                  :disabled="!f.id"
                  @change="toggleSelected(f.id)"
                />
              </td>
              <td>{{ f.properties.name }}</td>
              <td>
                <span v-if="f.properties.type" class="type-badge" :style="{ background: f.properties.type.color + '22', color: f.properties.type.color }">
                  {{ f.properties.type.name }}
                </span>
              </td>
              <td class="hide-mobile">{{ f.properties.city }}</td>
              <td class="hide-mobile">{{ f.properties.country }}</td>
              <td>
                <span v-if="f.properties.visited_unknown_year">?</span>
                <span v-else>{{ (f.properties.years_visited ?? []).join(', ') }}</span>
              </td>
              <td class="hide-mobile">
                <span v-if="f.properties.rating" style="color: #f5a623">{{ '★'.repeat(f.properties.rating) }}</span>
              </td>
              <td class="actions-cell">
                <button class="btn btn-small" @click="openEdit(f)">{{ t('manage.edit') }}</button>
                <button class="btn btn-small btn-danger" @click="confirmDelete(f)">{{ t('manage.delete') }}</button>
                <button v-if="isGeocodeFailed(f)" class="btn btn-small" @click="retryGeocode(f)" :disabled="retrying === f.id">
                  {{ retrying === f.id ? '...' : t('manage.retry') }}
                </button>
              </td>
            </tr>
            <!-- Stands in for the rows below that are not rendered yet (see useProgressiveRows). -->
            <tr v-if="rowsSpacerHeight" ref="rowsSpacer" class="rows-spacer" aria-hidden="true" :style="{ height: `${rowsSpacerHeight}px` }">
              <td colspan="8"></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Cards (mobile interface): same data and actions as the table rows. -->
      <template v-else>
        <div class="mobile-list-controls">
          <label class="mobile-select-all">
            <input
              type="checkbox"
              :checked="allVisibleSelected"
              :disabled="!visibleSelectableIds.length"
              @change="toggleSelectAllVisible"
            />
            {{ t('manage.selectAll') }}
          </label>
          <select v-model="sortKey" :aria-label="t('manage.sortBy')">
            <option v-for="option in SORT_OPTIONS" :key="option.key" :value="option.key">
              {{ t('manage.sortBy') }}: {{ t(option.labelKey) }}
            </option>
          </select>
          <button
            type="button"
            class="btn sort-direction"
            :title="sortAsc ? t('manage.sortAscending') : t('manage.sortDescending')"
            :aria-label="sortAsc ? t('manage.sortAscending') : t('manage.sortDescending')"
            @click="sortAsc = !sortAsc"
          >
            {{ sortAsc ? '▲' : '▼' }}
          </button>
        </div>
        <ul class="location-cards">
          <li
            v-for="(f, idx) in renderedLocations"
            :key="f.id ?? idx"
            class="location-card"
            :class="{ 'row-failed': isGeocodeFailed(f) }"
          >
            <label class="card-check">
              <input
                type="checkbox"
                :checked="isSelected(f.id)"
                :disabled="!f.id"
                :aria-label="f.properties.name"
                @change="toggleSelected(f.id)"
              />
            </label>
            <div class="card-body">
              <div class="card-title">
                <strong>{{ f.properties.name }}</strong>
                <span v-if="f.properties.type" class="type-badge" :style="{ background: f.properties.type.color + '22', color: f.properties.type.color }">
                  {{ f.properties.type.name }}
                </span>
              </div>
              <div class="card-meta">
                <span v-if="f.properties.city || f.properties.country">
                  {{ [f.properties.city, f.properties.country].filter(Boolean).join(', ') }}
                </span>
                <span v-if="f.properties.visited_unknown_year">📅 ?</span>
                <span v-else-if="(f.properties.years_visited ?? []).length">📅 {{ f.properties.years_visited.join(', ') }}</span>
                <span v-if="f.properties.rating" class="card-rating">{{ '★'.repeat(f.properties.rating) }}</span>
              </div>
              <div class="card-actions">
                <button class="btn btn-small" @click="openEdit(f)">{{ t('manage.edit') }}</button>
                <button class="btn btn-small btn-danger" @click="confirmDelete(f)">{{ t('manage.delete') }}</button>
                <button v-if="isGeocodeFailed(f)" class="btn btn-small" @click="retryGeocode(f)" :disabled="retrying === f.id">
                  {{ retrying === f.id ? '...' : t('manage.retry') }}
                </button>
              </div>
            </div>
          </li>
          <!-- Same progressive rendering as the table rows (see useProgressiveRows). -->
          <li v-if="rowsSpacerHeight" ref="rowsSpacer" class="rows-spacer" aria-hidden="true" :style="{ height: `${rowsSpacerHeight}px` }"></li>
        </ul>
      </template>
    </template>

    <!-- Edit dialog -->
    <div v-if="editing" class="overlay" @click.self="editing = null">
      <div class="dialog" style="max-width: 600px">
        <h3>{{ t('manage.editTitle') }}</h3>
        <div class="form-grid">
          <div class="field"><label>{{ t('location.name') }}</label><input v-model="editForm.name" /></div>
          <div class="field">
            <label>{{ t('location.type') }}</label>
            <select v-model="editForm.type_id">
              <option value="">—</option>
              <option v-for="lt in typesStore.types" :key="lt.id" :value="lt.id">{{ lt.name }}</option>
            </select>
          </div>
          <div class="field"><label>{{ t('location.city') }}</label><input v-model="editForm.city" /></div>
          <div class="field"><label>{{ t('location.country') }}</label><input v-model="editForm.country" /></div>
          <div class="field"><label>{{ t('location.latitude') }}</label><input v-model.number="editForm.lat" type="number" step="any" /></div>
          <div class="field"><label>{{ t('location.longitude') }}</label><input v-model.number="editForm.lng" type="number" step="any" /></div>
        </div>
        <div class="field"><label>{{ t('location.link') }}</label><input v-model="editForm.link" type="url" /></div>
        <div class="field">
          <label>{{ t('location.rating') }}</label>
          <div class="star-rating">
            <button v-for="star in 5" :key="star" type="button" class="star-btn" :class="{ active: editForm.rating !== null && star <= editForm.rating }" @click="editForm.rating = star">★</button>
            <button v-if="editForm.rating !== null" type="button" class="clear-rating" @click="editForm.rating = null">×</button>
          </div>
        </div>
        <div class="field"><label>{{ t('location.note') }}</label><textarea v-model="editForm.comments" rows="2"></textarea></div>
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

    <!-- Delete confirm dialog -->
    <div v-if="toDelete" class="overlay" @click.self="toDelete = null">
      <div class="dialog">
        <h3>{{ t('manage.delete') }}</h3>
        <p>{{ t('manage.deleteConfirm', { name: toDelete.properties.name }) }}</p>
        <div class="dialog-actions">
          <button class="btn" @click="toDelete = null">{{ t('manage.cancel') }}</button>
          <button class="btn btn-danger" @click="doDelete" :disabled="!!deleting">{{ t('manage.confirmBtn') }}</button>
        </div>
      </div>
    </div>

    <div v-if="bulkEditing" class="overlay" @click.self="bulkEditing = false">
      <div class="dialog" style="max-width: 520px">
        <h3>{{ t('manage.bulkEditTitle') }}</h3>
        <p class="text-secondary">{{ t('manage.selectedCount', { count: selectedCount }) }}</p>
        <div class="form-grid single-column">
          <div class="field">
            <label>{{ t('manage.bulkType') }}</label>
            <select v-model="bulkForm.type_id">
              <option value="">{{ t('manage.noChange') }}</option>
              <option v-for="lt in typesStore.types" :key="lt.id" :value="lt.id">{{ lt.name }}</option>
            </select>
          </div>
          <div class="field">
            <label>{{ t('manage.bulkRating') }}</label>
            <select v-model="bulkForm.rating">
              <option value="">{{ t('manage.noChange') }}</option>
              <option v-for="value in [1, 2, 3, 4, 5]" :key="value" :value="String(value)">{{ value }}</option>
            </select>
          </div>
          <div class="field">
            <label>{{ t('manage.bulkAddYear') }}</label>
            <input v-model.number="bulkForm.year_to_add" type="number" min="1900" :max="currentYear" />
          </div>
        </div>
        <div class="dialog-actions">
          <button class="btn" @click="bulkEditing = false">{{ t('manage.cancel') }}</button>
          <button class="btn btn-primary" :disabled="bulkSaving || !canApplyBulkEdit" @click="saveBulkEdit">
            {{ t('manage.bulkApply') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLocationsStore } from '@/stores/locations';
import { useTypesStore } from '@/stores/types';
import { useUiMode } from '@/composables/useUiMode';
import { useProgressiveRows } from '@/composables/useProgressiveRows';
import type { LocationFeature } from '@/types';

const { t } = useI18n();
const { isMobile } = useUiMode();

/** Sort choices offered by the mobile card list (the table sorts via its headers). */
const SORT_OPTIONS = [
  { key: 'name', labelKey: 'location.name' },
  { key: 'type', labelKey: 'location.type' },
  { key: 'city', labelKey: 'location.city' },
  { key: 'country', labelKey: 'location.country' },
  { key: 'years', labelKey: 'location.visitedYears' },
  { key: 'rating', labelKey: 'location.rating' },
] as const;
const locationsStore = useLocationsStore();
const typesStore = useTypesStore();

/** What is typed in the search box. */
const searchInput = ref('');
/**
 * The query the table is filtered by: `searchInput`, applied once typing
 * pauses. Filtering, sorting and re-rendering the table on every keystroke
 * made typing lag with many locations.
 */
const search = ref('');
const SEARCH_DEBOUNCE_MS = 150;
let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchInput, (value) => {
  if (searchTimer !== null) clearTimeout(searchTimer);
  // Clearing the box shows everything again right away.
  if (!value) {
    searchTimer = null;
    search.value = '';
    return;
  }
  searchTimer = setTimeout(() => {
    searchTimer = null;
    search.value = value;
  }, SEARCH_DEBOUNCE_MS);
});
onUnmounted(() => {
  if (searchTimer !== null) clearTimeout(searchTimer);
});
const sortKey = ref<string>('name');
const sortAsc = ref(true);
const currentYear = new Date().getFullYear();
const newYear = ref(currentYear);
const selectedIds = ref<Set<string>>(new Set());
const bulkEditing = ref(false);
const bulkSaving = ref(false);
const bulkForm = reactive({
  type_id: '',
  rating: '',
  year_to_add: undefined as number | undefined,
});

// Edit
const editing = ref<LocationFeature | null>(null);
const saving = ref(false);
const editForm = reactive({
  name: '', type_id: '', city: '', country: '', link: '',
  lat: 0, lng: 0,
  rating: null as number | null, comments: '',
  years_visited: [] as number[], visited_unknown_year: false,
});

// Delete
const toDelete = ref<LocationFeature | null>(null);
const deleting = ref<string | null>(null);

// Geocode retry
const retrying = ref<string | null>(null);
const retryingAll = ref(false);

const features = computed(() => locationsStore.collection.features);

function isGeocodeFailed(f: LocationFeature): boolean {
  const [lng, lat] = f.geometry.coordinates;
  return lat === 0 && lng === 0;
}

const failedLocations = computed(() => features.value.filter(isGeocodeFailed));
const visibleSelectableIds = computed(() =>
  sortedLocations.value
    .map((feature) => feature.id)
    .filter((id): id is string => Boolean(id))
);
const selectedCount = computed(() => selectedIds.value.size);
const allVisibleSelected = computed(() =>
  visibleSelectableIds.value.length > 0
  && visibleSelectableIds.value.every((id) => selectedIds.value.has(id))
);
const canApplyBulkEdit = computed(() =>
  Boolean(bulkForm.type_id)
  || bulkForm.rating !== ''
  || Boolean(bulkForm.year_to_add)
);

/** Separates fields in the search text; cannot be typed, so no match spans two fields. */
const FIELD_SEPARATOR = '\u0000';

/**
 * Lower-cased searchable text per location, built once per locations
 * change instead of lower-casing every field of every location on every
 * search. A query matches a location exactly when it matched one of these
 * fields before: name, city, country, type name or a visited year.
 */
const searchText = computed(() => {
  const texts = new Map<LocationFeature, string>();
  for (const f of features.value) {
    const p = f.properties;
    texts.set(f, [p.name, p.city, p.country, p.type?.name || '', ...(p.years_visited ?? []).map(String)]
      .join(FIELD_SEPARATOR)
      .toLowerCase());
  }
  return texts;
});

const filteredLocations = computed(() => {
  const q = search.value.toLowerCase();
  if (!q) return features.value;
  const texts = searchText.value;
  return features.value.filter((f) => texts.get(f)!.includes(q));
});

/** Same ordering as `String#localeCompare` without arguments, but created once. */
const collator = new Intl.Collator();

/** Sort key of the 'years' column: earliest visit, unknown year first, unvisited last. */
function yearsSortKey(f: LocationFeature): number {
  const p = f.properties;
  return (p.years_visited ?? []).length ? Math.min(...p.years_visited) : p.visited_unknown_year ? 0 : Infinity;
}

const sortedLocations = computed(() => {
  const dir = sortAsc.value ? 1 : -1;
  const list = [...filteredLocations.value];
  switch (sortKey.value) {
    case 'name': return list.sort((a, b) => collator.compare(a.properties.name, b.properties.name) * dir);
    case 'type': return list.sort((a, b) => collator.compare(a.properties.type?.name || '', b.properties.type?.name || '') * dir);
    case 'city': return list.sort((a, b) => collator.compare(a.properties.city, b.properties.city) * dir);
    case 'country': return list.sort((a, b) => collator.compare(a.properties.country, b.properties.country) * dir);
    case 'years': {
      // Compute each key once instead of twice per comparison.
      const keys = new Map(list.map((f) => [f, yearsSortKey(f)]));
      return list.sort((a, b) => (keys.get(a)! - keys.get(b)!) * dir);
    }
    case 'rating': return list.sort((a, b) => ((a.properties.rating ?? 0) - (b.properties.rating ?? 0)) * dir);
    default: return list;
  }
});

/**
 * The rows actually rendered: from the top down to just below the
 * viewport; the rest render as the user scrolls (see useProgressiveRows).
 */
const {
  spacer: rowsSpacer,
  renderedItems: renderedLocations,
  spacerHeight: rowsSpacerHeight,
} = useProgressiveRows(sortedLocations, { resetOn: [search, sortKey, sortAsc] });

function setSort(key: string) {
  if (sortKey.value === key) { sortAsc.value = !sortAsc.value; }
  else { sortKey.value = key; sortAsc.value = true; }
}

function sortIcon(key: string): string {
  if (sortKey.value !== key) return '';
  return sortAsc.value ? '▲' : '▼';
}

function isSelected(id: string | null): boolean {
  return id !== null && selectedIds.value.has(id);
}

function toggleSelected(id: string | null) {
  if (!id) return;
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}

function toggleSelectAllVisible() {
  const next = new Set(selectedIds.value);
  if (allVisibleSelected.value) {
    for (const id of visibleSelectableIds.value) next.delete(id);
  } else {
    for (const id of visibleSelectableIds.value) next.add(id);
  }
  selectedIds.value = next;
}

function clearSelection() {
  selectedIds.value = new Set();
}

function exportCsv() {
  const header = ['name', 'type', 'city', 'country', 'link', 'visited', 'latitude', 'longitude', 'rating', 'note'];
  const rows = sortedLocations.value.map((f) => {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    const visited = p.visited_unknown_year ? '-' : (p.years_visited ?? []).join(', ');
    return [p.name, p.type?.name || '', p.city, p.country, p.link || '', visited, String(lat), String(lng), p.rating != null ? String(p.rating) : '', p.comments || '']
      .map((v) => `"${v.replace(/"/g, '""')}"`)
      .join(',');
  });
  const csv = [header.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'locations.csv'; a.click();
  URL.revokeObjectURL(url);
}

function openEdit(f: LocationFeature) {
  editing.value = f;
  const [lng, lat] = f.geometry.coordinates;
  editForm.name = f.properties.name;
  editForm.type_id = f.properties.type?.id || '';
  editForm.city = f.properties.city;
  editForm.country = f.properties.country;
  editForm.link = f.properties.link || '';
  editForm.lat = lat;
  editForm.lng = lng;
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
      geometry: { type: 'Point', coordinates: [editForm.lng, editForm.lat] },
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
  } finally { saving.value = false; }
}

async function saveBulkEdit() {
  if (!canApplyBulkEdit.value || !selectedIds.value.size) return;
  bulkSaving.value = true;
  try {
    await locationsStore.bulkUpdateLocations([...selectedIds.value], {
      type_id: bulkForm.type_id || undefined,
      rating: bulkForm.rating === '' ? undefined : Number(bulkForm.rating),
      year_to_add: bulkForm.year_to_add || undefined,
    });
    bulkEditing.value = false;
    bulkForm.type_id = '';
    bulkForm.rating = '';
    bulkForm.year_to_add = undefined;
    clearSelection();
  } finally {
    bulkSaving.value = false;
  }
}

function confirmDelete(f: LocationFeature) { toDelete.value = f; }

async function doDelete() {
  if (!toDelete.value?.id) return;
  deleting.value = toDelete.value.id;
  try {
    await locationsStore.deleteLocation(toDelete.value.id);
    const next = new Set(selectedIds.value);
    next.delete(toDelete.value.id);
    selectedIds.value = next;
  } finally { deleting.value = null; toDelete.value = null; }
}

async function retryGeocode(f: LocationFeature) {
  if (!f.id) return;
  retrying.value = f.id;
  try { await locationsStore.geocodeLocation(f.id); } catch {}
  finally { retrying.value = null; }
}

async function retryAllGeocode() {
  retryingAll.value = true;
  for (const f of failedLocations.value) {
    if (!f.id) continue;
    retrying.value = f.id;
    try { await locationsStore.geocodeLocation(f.id); await new Promise((r) => setTimeout(r, 1200)); } catch {}
    retrying.value = null;
  }
  retryingAll.value = false;
}

onMounted(async () => {
  await Promise.all([locationsStore.fetchLocations(), typesStore.fetchTypes()]);
});
</script>

<style scoped>
.page-container {
  max-width: 1400px;
  margin: 0 auto;
  padding: 1.5rem;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1rem;
}

.page-header h2 { margin: 0; }
.header-actions { display: flex; gap: 0.5rem; }

.geocode-banner {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 1rem;
  margin-bottom: 1rem;
  background: #fef3c7;
  border: 1px solid #f59e0b;
  border-radius: 8px;
  font-size: 0.85rem;
  color: #92400e;
}

.search-bar {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.search-bar input { max-width: 300px; }

.search-count {
  font-size: 0.8rem;
  color: var(--color-text-secondary);
}

.bulk-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  margin-bottom: 1rem;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.bulk-toolbar-actions {
  display: flex;
  gap: 0.5rem;
}

.table-wrap { overflow-x: auto; }

.row-failed { background: #fef3c7 !important; }

.rows-spacer td { padding: 0; border: none; }
.rows-spacer:hover td { background: none; }

.type-badge {
  padding: 0.15rem 0.5rem;
  border-radius: 10px;
  font-size: 0.75rem;
  font-weight: 500;
}

.actions-cell {
  display: flex;
  gap: 0.3rem;
  white-space: nowrap;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}

.single-column {
  grid-template-columns: 1fr;
}

.star-rating { display: flex; align-items: center; gap: 0.2rem; }
.star-btn { background: none; border: none; font-size: 1.4rem; color: #ccc; cursor: pointer; padding: 0; }
.star-btn.active { color: #f5a623; }
.clear-rating { background: none; border: none; font-size: 1.1rem; cursor: pointer; color: var(--color-text-secondary); margin-left: 0.4rem; }

.year-chips { display: flex; flex-wrap: wrap; gap: 0.3rem; align-items: center; }
.year-chip { display: inline-flex; align-items: center; gap: 0.2rem; padding: 0.15rem 0.4rem; background: var(--color-primary-light); color: var(--color-primary); border-radius: 10px; font-size: 0.75rem; }
.year-chip button { background: none; border: none; color: var(--color-primary); cursor: pointer; font-size: 0.9rem; padding: 0; }
.add-year-inline { display: flex; gap: 0.25rem; align-items: center; }
.year-input { width: 70px; padding: 0.2rem 0.4rem; font-size: 0.8rem; }
.checkbox-label { display: flex; align-items: center; gap: 0.4rem; font-size: 0.8rem; margin-top: 0.25rem; }
.checkbox-label input { width: auto; }

/* Mobile interface (see stores/uiMode.ts): <html data-ui="mobile">. */
[data-ui="mobile"] .page-container { padding: 1rem; }
[data-ui="mobile"] .page-header { flex-direction: column; align-items: flex-start; gap: 0.5rem; }
[data-ui="mobile"] .bulk-toolbar { flex-direction: column; align-items: flex-start; }
[data-ui="mobile"] .form-grid { grid-template-columns: 1fr; }
[data-ui="mobile"] .header-actions,
[data-ui="mobile"] .header-actions .btn { width: 100%; }
[data-ui="mobile"] .search-bar { flex-direction: column; align-items: stretch; gap: 0.35rem; }
[data-ui="mobile"] .search-bar input { max-width: none; }
[data-ui="mobile"] .bulk-toolbar { align-items: stretch; }
[data-ui="mobile"] .bulk-toolbar-actions .btn { flex: 1; }
[data-ui="mobile"] .geocode-banner { flex-wrap: wrap; }
/* Edit dialog: touch-sized rating stars and year chips. */
[data-ui="mobile"] .star-btn { min-width: 44px; min-height: 44px; font-size: 1.6rem; }
[data-ui="mobile"] .clear-rating,
[data-ui="mobile"] .year-chip button { min-width: 44px; min-height: 44px; }
[data-ui="mobile"] .year-chip { padding: 0 0 0 0.6rem; font-size: 0.85rem; border-radius: 22px; }
[data-ui="mobile"] .year-input { width: 96px; }
[data-ui="mobile"] .checkbox-label { min-height: 44px; font-size: 0.9rem; }

/* Mobile card list */
.mobile-list-controls {
  display: grid;
  grid-template-columns: auto 1fr 44px;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.mobile-select-all {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 44px;
  font-size: 0.85rem;
  white-space: nowrap;
}
.mobile-select-all input,
.card-check input { width: 22px; height: 22px; min-height: 0; }
.sort-direction { padding: 0; }
.location-cards {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.location-card {
  display: flex;
  gap: 0.25rem;
  padding: 0.5rem 0.75rem 0.75rem 0.25rem;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 10px;
}
.card-check {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding-top: 0.6rem;
}
.card-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.25rem; padding-top: 0.45rem; }
.card-title { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; font-size: 0.95rem; }
.card-title strong { overflow-wrap: anywhere; }
.card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  font-size: 0.8rem;
  color: var(--color-text-secondary);
}
.card-rating { color: #f5a623; }
.card-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.35rem; }
.card-actions .btn { flex: 0 1 auto; min-width: 96px; }
</style>
