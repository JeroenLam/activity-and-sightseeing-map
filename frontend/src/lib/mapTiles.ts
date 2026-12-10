import L, { type TileLayerOptions } from 'leaflet';
import type { MapTileSet } from '@/types';

/**
 * The background map styles users can choose from (Profile → Map style).
 *
 * Every style is a raster tile service that needs no API key. Some styles
 * consist of a base layer plus overlay layers drawn on top of it: the
 * "simple" styles, for instance, use a plain base (land, water, country
 * borders) with a separate reference layer for place names, so the labels
 * stay crisp and can show more or fewer places by zoom level.
 *
 * Styles:
 * - Detailed: OpenStreetMap, Carto Voyager, OpenTopoMap (roads, land use, ...).
 * - Simple: Esri's Light / Dark Gray Canvas. Muted land, water and rivers,
 *   country and region borders, and city and town names that appear as you
 *   zoom in; roads only show faintly at high zoom. `simple` picks the light
 *   or dark variant from the app theme.
 * - Clean: Carto Positron / Dark Matter (light/dark, with streets but very
 *   low contrast).
 * - Terrain: Esri shaded relief with borders and place names, no roads.
 * - Satellite: Esri imagery, with or without borders and place names.
 * - `auto`: the default; OpenStreetMap in light mode, Carto Dark in dark mode.
 */

export type ResolvedMapTileSet = Exclude<MapTileSet, 'auto' | 'simple'>;

/** Groups for the style picker. */
export type MapTileGroup = 'automatic' | 'simple' | 'detailed' | 'terrain' | 'satellite';

export interface MapTileOption {
    id: MapTileSet;
    /** Display name; brand names are not translated. */
    label: string;
    /** i18n key overriding `label` for styles named after what they look like. */
    labelKey?: string;
    group: MapTileGroup;
}

/** One raster tile layer of a style. */
export interface TileLayerDefinition {
    url: string;
    options: TileLayerOptions;
}

export interface MapTileDefinition extends TileLayerDefinition {
    id: ResolvedMapTileSet;
    label: string;
    /** Layers drawn on top of the base, e.g. borders and place names. */
    overlays?: TileLayerDefinition[];
}

export const MAP_TILE_OPTIONS: MapTileOption[] = [
    { id: 'auto', label: 'Auto', labelKey: 'profile.mapTileAuto', group: 'automatic' },
    { id: 'simple', label: 'Simple', labelKey: 'profile.mapTileSimple', group: 'simple' },
    { id: 'simple-light', label: 'Simple light', labelKey: 'profile.mapTileSimpleLight', group: 'simple' },
    { id: 'simple-dark', label: 'Simple dark', labelKey: 'profile.mapTileSimpleDark', group: 'simple' },
    { id: 'carto-light', label: 'Carto Positron', group: 'simple' },
    { id: 'carto-dark', label: 'Carto Dark Matter', group: 'simple' },
    { id: 'openstreetmap', label: 'OpenStreetMap', group: 'detailed' },
    { id: 'carto-voyager', label: 'Carto Voyager', group: 'detailed' },
    { id: 'opentopomap', label: 'OpenTopoMap', group: 'terrain' },
    { id: 'terrain', label: 'Terrain', labelKey: 'profile.mapTileTerrain', group: 'terrain' },
    { id: 'esri-world-imagery', label: 'Esri Satellite', group: 'satellite' },
    { id: 'esri-hybrid', label: 'Satellite with labels', labelKey: 'profile.mapTileHybrid', group: 'satellite' },
];

/** Order of the groups in the style picker. */
export const MAP_TILE_GROUPS: MapTileGroup[] = ['automatic', 'simple', 'detailed', 'terrain', 'satellite'];

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_ATTRIBUTION = 'Tiles &copy; Esri';
const OSM_ATTRIBUTION = '&copy; OpenStreetMap contributors';
const CARTO_ATTRIBUTION = `${OSM_ATTRIBUTION} &copy; CARTO`;

/** An Esri tile service URL (Esri orders tile coordinates z/y/x). */
function esri(service: string): string {
    return `${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`;
}

/**
 * Highest zoom the app lets these maps go to. Tiles are only *published*
 * up to `maxNativeZoom`; beyond it Leaflet enlarges the last level, so the
 * map stays usable (e.g. when panning to a location at zoom 14) instead of
 * turning blank.
 */
const MAX_ZOOM = 19;

/**
 * Esri's Gray Canvas: a deliberately quiet base map (land, water, rivers,
 * borders) meant to sit under data, with names in a separate reference
 * layer. Published up to zoom 16.
 */
function grayCanvas(variant: 'Light' | 'Dark'): Omit<MapTileDefinition, 'id' | 'label'> {
    const options: TileLayerOptions = { maxNativeZoom: 16, maxZoom: MAX_ZOOM };
    return {
        url: esri(`Canvas/World_${variant}_Gray_Base`),
        options: { ...options, attribution: `${ESRI_ATTRIBUTION} &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors` },
        overlays: [{ url: esri(`Canvas/World_${variant}_Gray_Reference`), options }],
    };
}

const MAP_TILE_DEFINITIONS: Record<ResolvedMapTileSet, MapTileDefinition> = {
    'openstreetmap': {
        id: 'openstreetmap',
        label: 'OpenStreetMap',
        url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        options: {
            attribution: OSM_ATTRIBUTION,
            maxZoom: 19,
        },
    },
    'simple-light': { id: 'simple-light', label: 'Simple light', ...grayCanvas('Light') },
    'simple-dark': { id: 'simple-dark', label: 'Simple dark', ...grayCanvas('Dark') },
    'carto-light': {
        id: 'carto-light',
        label: 'Carto Positron',
        url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
        options: {
            attribution: CARTO_ATTRIBUTION,
            maxZoom: 20,
            subdomains: 'abcd',
        },
    },
    'carto-dark': {
        id: 'carto-dark',
        label: 'Carto Dark Matter',
        url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
        options: {
            attribution: CARTO_ATTRIBUTION,
            maxZoom: 20,
            subdomains: 'abcd',
        },
    },
    'carto-voyager': {
        id: 'carto-voyager',
        label: 'Carto Voyager',
        url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
        options: {
            attribution: CARTO_ATTRIBUTION,
            maxZoom: 20,
            subdomains: 'abcd',
        },
    },
    'opentopomap': {
        id: 'opentopomap',
        label: 'OpenTopoMap',
        url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
        options: {
            attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap',
            maxZoom: 17,
        },
    },
    'terrain': {
        // Shaded relief and natural colors, no roads; published up to zoom 13.
        id: 'terrain',
        label: 'Terrain',
        url: esri('World_Terrain_Base'),
        options: {
            attribution: `${ESRI_ATTRIBUTION} &mdash; Source: USGS, Esri, TANA, DeLorme, NPS`,
            maxNativeZoom: 13,
            maxZoom: MAX_ZOOM,
        },
        overlays: [{ url: esri('Reference/World_Boundaries_and_Places'), options: { maxZoom: MAX_ZOOM } }],
    },
    'esri-world-imagery': {
        id: 'esri-world-imagery',
        label: 'Esri Satellite',
        url: esri('World_Imagery'),
        options: {
            attribution: ESRI_ATTRIBUTION,
            maxZoom: 19,
        },
    },
    'esri-hybrid': {
        id: 'esri-hybrid',
        label: 'Satellite with labels',
        url: esri('World_Imagery'),
        options: {
            attribution: `${ESRI_ATTRIBUTION} &mdash; Source: Esri, Maxar, Earthstar Geographics`,
            maxZoom: 19,
        },
        overlays: [{ url: esri('Reference/World_Boundaries_and_Places'), options: { maxZoom: 19 } }],
    },
};

/** The concrete style to show: `auto` and `simple` depend on the app theme. */
export function resolveMapTileSet(tileSet: MapTileSet, darkMode: boolean): ResolvedMapTileSet {
    if (tileSet === 'auto') {
        return darkMode ? 'carto-dark' : 'openstreetmap';
    }
    if (tileSet === 'simple') {
        return darkMode ? 'simple-dark' : 'simple-light';
    }
    // Settings saved by a newer or older app version may name a style that
    // does not exist here; fall back instead of showing no map at all.
    return tileSet in MAP_TILE_DEFINITIONS ? tileSet : resolveMapTileSet('auto', darkMode);
}

export function getMapTileDefinition(tileSet: MapTileSet, darkMode: boolean): MapTileDefinition {
    return MAP_TILE_DEFINITIONS[resolveMapTileSet(tileSet, darkMode)];
}

/**
 * Create the Leaflet layer for a style: its base tiles plus any overlays,
 * as one group so callers can add, remove and swap it as a unit.
 */
export function createMapTileLayer(definition: MapTileDefinition): L.LayerGroup {
    const layers = [definition, ...(definition.overlays ?? [])].map((layer) => L.tileLayer(layer.url, layer.options));
    return L.layerGroup(layers);
}
