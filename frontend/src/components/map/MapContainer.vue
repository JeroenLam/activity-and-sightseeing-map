<template>
  <div ref="mapEl" class="map-container"></div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LocationFeature } from '@/types';
import { getIconPath, iconPathsVersion } from '@/composables/useIconPath';
import { useI18n } from 'vue-i18n';
import { useThemeStore } from '@/stores/theme';
import { useSettingsStore } from '@/stores/settings';
import { getMapTileDefinition } from '@/lib/mapTiles';
import { LocationCanvasMarker, type LocationMarkerStyle } from '@/lib/canvasLocationMarker';
import { markerAppearanceKey } from '@/lib/markerAtlas';
import { WebGLLocationMarker, WebGLMarkerLayer } from '@/lib/webglMarkerLayer';

const { t } = useI18n();
const themeStore = useThemeStore();
const settingsStore = useSettingsStore();

const props = withDefaults(defineProps<{
  features: LocationFeature[];
  markerSize: number;
  visitedOpacity: number;
  unvisitedOpacity: number;
  initialLat?: number;
  initialLng?: number;
  initialZoom?: number;
}>(), {
  initialLat: 52.1,
  initialLng: 5.3,
  initialZoom: 7,
});

const emit = defineEmits<{
  'bounds-change': [visible: LocationFeature[]];
  edit: [feature: LocationFeature];
  'add-year': [feature: LocationFeature];
}>();

const mapEl = ref<HTMLDivElement>();
let map: L.Map | null = null;
let tileLayer: L.TileLayer | null = null;
let resizeObserver: ResizeObserver | null = null;
const tileDefinition = computed(() => getMapTileDefinition(settingsStore.settings.map_tile_set, themeStore.dark));

function invalidateMapSize() {
  if (!map) return;
  map.invalidateSize({ pan: false, animate: false });
}

function isVisited(f: LocationFeature): boolean {
  return (f.properties.years_visited ?? []).length > 0 || f.properties.visited_unknown_year;
}

/** The canvas drawing style for a feature's marker under the current props. */
function markerStyle(f: LocationFeature): LocationMarkerStyle {
  const visited = isVisited(f);
  return {
    color: f.properties.type?.color || '#9E9E9E',
    visited,
    size: props.markerSize,
    opacity: visited ? props.visitedOpacity : props.unvisitedOpacity,
    iconPath: getIconPath(f.properties.type?.icon),
  };
}

function buildPopup(f: LocationFeature): string {
  const p = f.properties;
  const visited = isVisited(f);
  const yearsStr = p.visited_unknown_year
    ? t('map.unknownYear')
    : (p.years_visited ?? []).join(', ');
  const statusLabel = visited ? t('map.visited') : t('map.notVisited');
  const ratingStr = p.rating ? '★'.repeat(p.rating) + '☆'.repeat(5 - p.rating) : '';

  let html = `<div class="popup-content">`;
  html += `<strong>${p.name}</strong>`;
  if (p.city || p.country) html += `<br><small>${[p.city, p.country].filter(Boolean).join(', ')}</small>`;
  if (p.type) html += `<br><span style="color:${p.type.color};font-size:0.8rem;">● ${p.type.name}</span>`;
  html += `<br><span class="popup-status ${visited ? 'visited' : 'unvisited'}">${statusLabel}</span>`;
  if (yearsStr) html += ` <small>(${yearsStr})</small>`;
  if (ratingStr) html += `<br><span style="color:#f5a623">${ratingStr}</span>`;
  if (p.comments) html += `<br><em style="font-size:0.8rem;color:#666">${p.comments}</em>`;
  if (p.link) html += `<br><a href="${p.link}" target="_blank" rel="noopener">${t('map.openLink')}</a>`;
  html += `<div class="popup-actions">`;
  html += `<button class="popup-btn popup-edit" data-id="${f.id}">✏️ ${t('manage.edit')}</button>`;
  if (!visited) {
    html += `<button class="popup-btn popup-add-year" data-id="${f.id}">📅 ${new Date().getFullYear()}</button>`;
  }
  html += `</div></div>`;
  return html;
}

/**
 * A map marker, drawn either by the WebGL layer (`webglMarkerLayer`) or,
 * where WebGL is unavailable, on a 2D canvas (`canvasLocationMarker`).
 * Both share the API used here: `getLatLng`, `setLatLng`, `markerStyle`,
 * `setMarkerStyle` and the `click` event.
 */
type LocationMarker = WebGLLocationMarker | LocationCanvasMarker;

/** A marker on the map together with the feature it currently shows. */
interface MarkerEntry {
  marker: LocationMarker;
  feature: LocationFeature;
  styleKey: string;
}

/** Markers currently on the map, keyed by feature id (see {@link featureKey}). */
const markerEntries = new Map<string, MarkerEntry>();

/**
 * Draws all markers on the GPU in one draw call (see `webglMarkerLayer`).
 * Null when WebGL is unavailable; markers then use the 2D fallback below.
 */
let webglLayer: WebGLMarkerLayer | null = null;

/**
 * 2D fallback: all markers are drawn into this one canvas (see
 * `canvasLocationMarker`). The padding keeps already-drawn markers visible
 * while panning, until the canvas is redrawn when the move ends.
 */
let markerRenderer: L.Canvas | null = null;
let markersLayer: L.LayerGroup | null = null;

/** One popup, reused for whichever marker was clicked last. */
let popup: L.Popup | null = null;

function featureKey(f: LocationFeature, index: number): string {
  return f.id ?? `index:${index}`;
}

/**
 * Open the shared popup on a marker. Its HTML is built only now, from the
 * entry's *current* feature, instead of for every marker on every render.
 */
function openPopupFor(entry: MarkerEntry) {
  if (!map || !popup) return;
  // Anchor the popup at the marker's top edge (the popup's own default
  // offset is 7px down), as the HTML markers' popupAnchor used to.
  popup.options.offset = L.point(0, 7 - props.markerSize / 2);
  popup.setLatLng(entry.marker.getLatLng()).setContent(buildPopup(entry.feature)).openOn(map);

  const el = popup.getElement();
  el?.querySelector('.popup-edit')?.addEventListener('click', () => {
    emit('edit', entry.feature);
    map?.closePopup(popup!);
  });
  el?.querySelector('.popup-add-year')?.addEventListener('click', () => {
    emit('add-year', entry.feature);
    map?.closePopup(popup!);
  });
}

function createMarkerEntry(f: LocationFeature, lat: number, lng: number, style: LocationMarkerStyle): MarkerEntry {
  const marker = webglLayer
    ? new WebGLLocationMarker([lat, lng], style)
    : new LocationCanvasMarker([lat, lng], style, { renderer: markerRenderer! });
  const entry: MarkerEntry = { marker, feature: f, styleKey: markerAppearanceKey(style) };
  marker.on('click', () => openPopupFor(entry));
  return entry;
}

function addMarker(marker: LocationMarker) {
  if (marker instanceof WebGLLocationMarker) webglLayer?.addMarker(marker);
  else markersLayer?.addLayer(marker);
}

function removeMarker(marker: LocationMarker) {
  if (marker instanceof WebGLLocationMarker) webglLayer?.removeMarker(marker);
  else markersLayer?.removeLayer(marker);
}

/**
 * Bring the markers on the map in line with `props.features`.
 *
 * This reconciles instead of rebuilding: markers are reused by feature id,
 * only features that appeared or disappeared add or remove a marker, and an
 * existing marker is only moved or restyled when that actually changed.
 * Either renderer batches all resulting redraws into one per frame.
 */
function renderMarkers() {
  if (!map) return;

  const seen = new Set<string>();
  props.features.forEach((f, index) => {
    const [lng, lat] = f.geometry.coordinates;
    if (lat === 0 && lng === 0) return;

    const key = featureKey(f, index);
    seen.add(key);
    const style = markerStyle(f);
    const styleKey = markerAppearanceKey(style);
    const entry = markerEntries.get(key);

    if (!entry) {
      const created = createMarkerEntry(f, lat, lng, style);
      markerEntries.set(key, created);
      addMarker(created.marker);
      return;
    }

    if (entry.feature !== f) {
      const position = entry.marker.getLatLng();
      if (position.lat !== lat || position.lng !== lng) entry.marker.setLatLng([lat, lng]);
      entry.feature = f;
    }
    if (entry.styleKey !== styleKey) {
      entry.marker.setMarkerStyle(style);
      entry.styleKey = styleKey;
    }
  });

  for (const [key, entry] of markerEntries) {
    if (!seen.has(key)) {
      removeMarker(entry.marker);
      markerEntries.delete(key);
    }
  }

  emitVisibleLocations();
}

/** The current markers, in no particular order. For tests and debugging. */
function getMarkerLayers(): LocationMarker[] {
  return [...markerEntries.values()].map((entry) => entry.marker);
}

/** The list last sent with 'bounds-change', to skip emitting identical lists. */
let lastVisible: LocationFeature[] | null = null;

function sameFeatures(a: LocationFeature[], b: LocationFeature[]): boolean {
  return a.length === b.length && a.every((f, i) => f === b[i]);
}

/**
 * Emit the features inside the current map bounds.
 *
 * This runs after every pan, zoom and marker render, and during startup
 * several times in a row. Each emitted array makes the map page re-sort and
 * re-render its sidebar list, so nothing is emitted when the visible
 * features are the same (same objects, same order) as last time.
 */
function emitVisibleLocations() {
  if (!map) return;
  const bounds = map.getBounds();
  const visible = props.features.filter((f) => {
    const [lng, lat] = f.geometry.coordinates;
    return bounds.contains([lat, lng]);
  });
  if (lastVisible && sameFeatures(lastVisible, visible)) return;
  lastVisible = visible;
  emit('bounds-change', visible);
}

function panTo(f: LocationFeature) {
  if (!map) return;
  const [lng, lat] = f.geometry.coordinates;
  map.setView([lat, lng], 14);
}

function syncTileLayer() {
  if (!map) return;
  if (tileLayer) {
    map.removeLayer(tileLayer);
  }
  tileLayer = L.tileLayer(tileDefinition.value.url, tileDefinition.value.options).addTo(map);
}

/** Which renderer draws the markers. For tests and debugging. */
function getMarkerRenderer(): 'webgl' | 'canvas' {
  return webglLayer ? 'webgl' : 'canvas';
}

defineExpose({ panTo, getMarkerLayers, getMarkerRenderer });

onMounted(() => {
  if (!mapEl.value) return;
  map = L.map(mapEl.value, { zoomControl: false }).setView([props.initialLat, props.initialLng], props.initialZoom);
  L.control.zoom({ position: 'topright' }).addTo(map);
  syncTileLayer();
  popup = L.popup({ maxWidth: 280 });
  webglLayer = WebGLMarkerLayer.create({ padding: 0.5 });
  if (webglLayer) {
    webglLayer.addTo(map);
  } else {
    markerRenderer = L.canvas({ padding: 0.5 });
    markersLayer = L.layerGroup().addTo(map);
  }

  // 'moveend' also fires after every zoom, so a separate 'zoomend' listener
  // would only recompute the visible locations twice.
  map.on('moveend', emitVisibleLocations);

  renderMarkers();

  // Keep Leaflet dimensions in sync when layout mode or breakpoints change.
  window.addEventListener('resize', invalidateMapSize);
  resizeObserver = new ResizeObserver(() => invalidateMapSize());
  resizeObserver.observe(mapEl.value);
  requestAnimationFrame(() => invalidateMapSize());
});

onUnmounted(() => {
  window.removeEventListener('resize', invalidateMapSize);
  resizeObserver?.disconnect();
  resizeObserver = null;
  // Remove the markers while their canvas renderer still exists: removing
  // them afterwards (as map.remove() would) schedules a redraw of the
  // already destroyed canvas, which then throws on the next frame.
  markersLayer?.clearLayers();
  webglLayer?.clearMarkers();
  map?.remove();
  map = null;
  markersLayer = null;
  webglLayer = null;
  markerRenderer = null;
  popup = null;
  markerEntries.clear();
  lastVisible = null;
});

let initialViewApplied = false;

watch(
  () => [props.initialLat, props.initialLng, props.initialZoom],
  ([lat, lng, zoom]) => {
    if (!map || initialViewApplied) return;
    if (lat !== 52.1 || lng !== 5.3 || zoom !== 7) {
      map.setView([lat as number, lng as number], zoom as number);
      initialViewApplied = true;
    }
  }
);

// Shallow on purpose: both callers replace the features array (a new
// computed result or a reassigned ref) whenever any feature changes, so a
// `deep` watcher only added a traversal of every feature's properties on
// each change.
watch(() => props.features, () => renderMarkers());

watch(
  () => [props.markerSize, props.visitedOpacity, props.unvisitedOpacity],
  () => renderMarkers(),
);

// Icon paths load lazily (see useIconPath); refresh markers when they arrive.
watch(iconPathsVersion, () => renderMarkers());

watch(
  () => tileDefinition.value.id,
  () => syncTileLayer(),
);
</script>

<style scoped>
.map-container {
  width: 100%;
  height: 100%;
}
</style>

<style>
.popup-content {
  font-size: 0.85rem;
  line-height: 1.5;
}

.popup-status.visited {
  color: #22c55e;
  font-weight: 500;
}

.popup-status.unvisited {
  color: #94a3b8;
}

.popup-actions {
  display: flex;
  gap: 0.4rem;
  margin-top: 0.5rem;
}

.popup-btn {
  padding: 0.2rem 0.5rem;
  font-size: 0.75rem;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #f8fafc;
  cursor: pointer;
}

.popup-btn:hover {
  background: #e2e8f0;
}
</style>
