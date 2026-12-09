import L from 'leaflet';
import type { LocationMarkerStyle } from '@/lib/canvasLocationMarker';
import { markerAppearanceKey, rasterizeAtlas, type AtlasLayout, type MarkerAtlas } from '@/lib/markerAtlas';
import { buildHitGrid, hitTestGrid, type HitGrid } from '@/lib/markerHitGrid';
import { createMarkerGLRenderer, type MarkerGLRenderer } from '@/lib/webglMarkerProgram';

/**
 * GPU-accelerated location markers: a Leaflet layer that draws every
 * marker with WebGL, in one draw call.
 *
 * Why: the 2D canvas renderer (`canvasLocationMarker`) already removed the
 * per-marker DOM, but it still re-runs `drawLocationMarker` (paths, a
 * blurred shadow, the icon) for every marker on every redraw, i.e. after
 * every pan and zoom. With a thousand markers that was the main cost of
 * moving the map on slower devices. Here each distinct marker *appearance*
 * is drawn once into a texture atlas (`markerAtlas`), and a redraw only
 * uploads four floats per marker and lets the GPU copy atlas cells into
 * place (`webglMarkerProgram`).
 *
 * How it fits into Leaflet: the layer extends `L.Renderer`, Leaflet's
 * documented base class for renderers. That base class sizes and positions
 * the drawing surface over the visible area plus padding, and moves and
 * scales it with the map during pans and zoom animations, so the WebGL
 * canvas behaves exactly like the 2D canvas renderer's. This class adds:
 *
 * - Projection: on every renderer update (move end, zoom, resize) all
 *   markers are projected to layer points, then to whole device pixels of
 *   the canvas. Snapping to device pixels keeps the atlas texels aligned
 *   with screen pixels, so markers look as sharp as directly drawn ones.
 * - Hit testing on the CPU from those projected points via a grid index
 *   (`markerHitGrid`), with the pointer cursor on hover and click events
 *   delivered through Leaflet's own event pipeline, mirroring what
 *   `L.Canvas` does for its paths (`_fireDOMEvent`, `_draggableMoved`).
 * - Markers ({@link WebGLLocationMarker}) are plain evented objects with
 *   the same small API as the 2D `LocationCanvasMarker` (`getLatLng`,
 *   `setLatLng`, `markerStyle`, `setMarkerStyle`, `on('click')`), so the map
 *   component can drive either renderer. Changes are batched into one
 *   redraw per animation frame.
 * - Device pixel ratio changes (moving the window to another screen,
 *   browser zoom) rebuild the atlas at the new resolution, and WebGL
 *   context loss is handled: drawing pauses on `webglcontextlost` and all
 *   GPU state is rebuilt on `webglcontextrestored`.
 *
 * {@link WebGLMarkerLayer.create} returns `null` when WebGL (with
 * instancing) is unavailable; callers then use the 2D canvas renderer.
 *
 * Draw order is insertion order (later markers on top), and a click goes
 * to the topmost marker under the pointer, as with the 2D canvas renderer.
 */

/** Leaflet internals used here, the same ones `L.Canvas` relies on. */
interface MapInternals {
    _animatingZoom?: boolean;
    _fireDOMEvent(e: Event, type: string, targets?: unknown[] | false): void;
    _draggableMoved(obj: unknown): boolean;
    /** `L.Map.Drag`; its `moving()` is untyped in @types/leaflet. */
    dragging: L.Handler & { moving?(): boolean };
}

/** `L.Renderer` internals that subclasses implement or use. */
interface RendererInternals {
    _map: L.Map;
    _container: HTMLCanvasElement;
    _bounds: L.Bounds;
    _update(): void;
    getEvents(): { [name: string]: L.LeafletEventHandlerFn };
}

const rendererProto = L.Renderer.prototype as unknown as RendererInternals;

/** Grid cell size (CSS px) of the hit-test index; a few markers wide. */
const HIT_GRID_CELL = 64;
/** Minimum delay between hover hit tests, as in `L.Canvas`. */
const HOVER_THROTTLE_MS = 32;

/**
 * Device pixel centers (relative to the canvas' top-left) of markers at
 * layer points `layerPoints`, for a canvas whose top-left is the layer
 * point `origin`. Rounded to whole device pixels; see the module docs.
 */
export function layerPointsToCanvasPixels(
    layerPoints: Float64Array,
    count: number,
    originX: number,
    originY: number,
    dpr: number,
    out = new Float64Array(count * 2),
): Float64Array {
    for (let i = 0; i < count; i++) {
        out[2 * i] = Math.round((layerPoints[2 * i] - originX) * dpr);
        out[2 * i + 1] = Math.round((layerPoints[2 * i + 1] - originY) * dpr);
    }
    return out;
}

/**
 * The canvas resolution (device pixels per CSS pixel) to draw a
 * `cssWidth` x `cssHeight` view at: the device pixel ratio, unless that
 * would make the canvas larger than the GPU allows (`maxWidth` x
 * `maxHeight`), in which case the largest scale that fits. The layer's
 * canvas covers the view plus padding on all sides (twice the view in each
 * direction by default), so on large high-DPI screens it can exceed those
 * limits. The browser then silently allocates a smaller buffer, which
 * offset and shrank the markers.
 */
export function fitCanvasScale(
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    maxWidth: number,
    maxHeight: number,
): number {
    if (cssWidth <= 0 || cssHeight <= 0) return dpr;
    return Math.min(dpr, maxWidth / cssWidth, maxHeight / cssHeight);
}

/**
 * Per-instance vertex data: `[centerX, centerY, u0, v0]` per marker, where
 * `(u0, v0)` is the top-left texture coordinate of the marker's atlas cell.
 */
export function buildInstanceData(
    canvasPixels: Float64Array,
    cellIndices: ArrayLike<number>,
    count: number,
    layout: AtlasLayout,
    out = new Float32Array(count * 4),
): Float32Array {
    for (let i = 0; i < count; i++) {
        const cell = cellIndices[i];
        out[4 * i] = canvasPixels[2 * i];
        out[4 * i + 1] = canvasPixels[2 * i + 1];
        out[4 * i + 2] = ((cell % layout.columns) * layout.cellSize) / layout.width;
        out[4 * i + 3] = (Math.floor(cell / layout.columns) * layout.cellSize) / layout.height;
    }
    return out;
}

/** A location marker drawn by a {@link WebGLMarkerLayer}. */
export class WebGLLocationMarker extends L.Evented {
    markerStyle: LocationMarkerStyle;
    /** Read by Leaflet's event pipeline (`_fireDOMEvent`). */
    options: { bubblingMouseEvents: boolean };
    private latlng: L.LatLng;
    /** The layer showing this marker, notified of changes. */
    layer: WebGLMarkerLayer | null = null;

    constructor(latlng: L.LatLngExpression, style: LocationMarkerStyle) {
        super();
        this.latlng = L.latLng(latlng);
        this.markerStyle = style;
        this.options = { bubblingMouseEvents: true };
    }

    getLatLng(): L.LatLng {
        return this.latlng;
    }

    setLatLng(latlng: L.LatLngExpression): this {
        this.latlng = L.latLng(latlng);
        this.layer?.requestRedraw();
        return this;
    }

    /** Change how the marker looks and schedule a redraw. */
    setMarkerStyle(style: LocationMarkerStyle): this {
        this.markerStyle = style;
        this.layer?.requestRedraw();
        return this;
    }
}

export interface WebGLMarkerLayerOptions {
    /** Extra drawn area around the view, relative to its size (as `L.Canvas`). */
    padding?: number;
    /** Leaflet pane; the overlay pane by default, like vector layers. */
    pane?: string;
}

export class WebGLMarkerLayer extends L.Renderer {
    /** Markers in draw order (insertion order of the Set). */
    private markers!: Set<WebGLLocationMarker>;
    private gl!: MarkerGLRenderer;
    private canvas!: HTMLCanvasElement;
    private atlas: MarkerAtlas | null = null;
    /** Snapshot of `markers` from the last redraw, indexable by hit tests. */
    private drawn: WebGLLocationMarker[] = [];
    private layerPoints = new Float64Array(0);
    private canvasPixels = new Float64Array(0);
    private cellIndices = new Uint16Array(0);
    private instances = new Float32Array(0);
    private hitGrid: HitGrid | null = null;
    private hitReach = 0;
    private redrawRequest: number | null = null;
    private hovered: WebGLLocationMarker | null = null;
    private hoverThrottled = false;
    private hoverTimer: ReturnType<typeof setTimeout> | null = null;
    private contextLost = false;
    /** Canvas pixels per CSS pixel; the device pixel ratio unless it had to be reduced. */
    private scale = 1;
    /** The device pixel ratio {@link scale} was chosen for. */
    private fittedDpr = 0;

    /**
     * Create a layer, or return `null` if WebGL is unavailable here, in
     * which case the caller should fall back to the 2D canvas renderer.
     */
    static create(options: WebGLMarkerLayerOptions = {}): WebGLMarkerLayer | null {
        const canvas = document.createElement('canvas');
        const gl = createMarkerGLRenderer(canvas);
        if (!gl) return null;
        return new WebGLMarkerLayer(canvas, gl, options);
    }

    /** Prefer {@link WebGLMarkerLayer.create}; this is public for tests. */
    constructor(canvas: HTMLCanvasElement, gl: MarkerGLRenderer, options: WebGLMarkerLayerOptions = {}) {
        super({ padding: 0.5, ...options } as L.RendererOptions);
        this.canvas = canvas;
        this.gl = gl;
        this.markers = new Set();
    }

    // ---- Marker management ------------------------------------------------

    addMarker(marker: WebGLLocationMarker): this {
        if (marker.layer && marker.layer !== this) marker.layer.removeMarker(marker);
        marker.layer = this;
        this.markers.add(marker);
        this.requestRedraw();
        return this;
    }

    removeMarker(marker: WebGLLocationMarker): this {
        if (!this.markers.delete(marker)) return this;
        marker.layer = null;
        if (this.hovered === marker) this.hovered = null;
        this.requestRedraw();
        return this;
    }

    clearMarkers(): this {
        for (const marker of this.markers) marker.layer = null;
        this.markers.clear();
        this.hovered = null;
        this.requestRedraw();
        return this;
    }

    /** The markers, in draw order. */
    getMarkers(): WebGLLocationMarker[] {
        return [...this.markers];
    }

    /** The topmost marker at a layer point, if any. Used for clicks and hover. */
    markerAtLayerPoint(point: L.Point): WebGLLocationMarker | null {
        if (!this.hitGrid) return null;
        const index = hitTestGrid(this.hitGrid, point.x, point.y, this.hitReach);
        return index >= 0 ? this.drawn[index] : null;
    }

    /** Schedule a redraw in the next animation frame (coalescing repeated calls). */
    requestRedraw(): void {
        const self = this as unknown as RendererInternals;
        if (!self._map || this.redrawRequest !== null) return;
        this.redrawRequest = L.Util.requestAnimFrame(() => {
            this.redrawRequest = null;
            this.redraw();
        });
    }

    // ---- L.Renderer implementation ---------------------------------------

    /** Called once by `L.Renderer#onAdd`. */
    _initContainer(): void {
        const self = this as unknown as RendererInternals;
        const canvas = this.canvas;
        self._container = canvas;
        L.DomUtil.addClass(canvas, 'leaflet-webgl-markers');
        L.DomEvent.on(canvas, 'mousemove', this.onMouseMove as L.DomEvent.EventHandlerFn, this);
        L.DomEvent.on(canvas, 'click dblclick mousedown mouseup contextmenu', this.onClick as L.DomEvent.EventHandlerFn, this);
        L.DomEvent.on(canvas, 'mouseout', this.onMouseOut as L.DomEvent.EventHandlerFn, this);
        // Let this layer, not the map, dispatch mouse events over the canvas
        // (the map skips DOM events from elements with this flag), as L.Canvas does.
        (canvas as unknown as Record<string, unknown>)._leaflet_disable_events = true;
        canvas.addEventListener('webglcontextlost', this.onContextLost);
        canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    }

    /**
     * Called by `L.Renderer#onRemove`. This releases the WebGL context, so
     * a layer is single-use: create a new one to show markers again.
     */
    _destroyContainer(): void {
        if (this.redrawRequest !== null) L.Util.cancelAnimFrame(this.redrawRequest);
        this.redrawRequest = null;
        if (this.hoverTimer !== null) clearTimeout(this.hoverTimer);
        this.hoverTimer = null;
        const canvas = this.canvas;
        canvas.removeEventListener('webglcontextlost', this.onContextLost);
        canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
        L.DomEvent.off(canvas);
        L.DomUtil.remove(canvas);
        this.gl.dispose();
        this.atlas = null;
        this.hitGrid = null;
    }

    /**
     * Resize and reposition the canvas over the view (plus padding) and
     * redraw. Runs after every move, zoom and resize, via `L.Renderer`.
     */
    _update(): void {
        const self = this as unknown as RendererInternals;
        const map = self._map as L.Map & MapInternals;
        // During a zoom animation the canvas is only CSS-transformed (by
        // L.Renderer); it is redrawn when the animation ends.
        if (map._animatingZoom && self._bounds) return;
        rendererProto._update.call(this);

        const bounds = self._bounds;
        const size = bounds.getSize();
        L.DomUtil.setPosition(this.canvas, bounds.min!);
        this.resizeCanvas(size.x, size.y);
        this.canvas.style.width = `${size.x}px`;
        this.canvas.style.height = `${size.y}px`;

        this.redraw();
        this.fire('update');
    }

    /**
     * Size the canvas for a `cssWidth` x `cssHeight` area and set
     * {@link scale}: the device pixel ratio if the GPU and browser allow a
     * canvas that large, otherwise the largest resolution they do allow.
     * Browsers can cap the drawing buffer below the GPU limits (e.g. on its
     * total pixel count), so the allocated buffer is checked as well.
     */
    private resizeCanvas(cssWidth: number, cssHeight: number): void {
        const dpr = window.devicePixelRatio || 1;
        const [maxWidth, maxHeight] = this.gl.maxCanvasSize;
        let scale = fitCanvasScale(cssWidth, cssHeight, dpr, maxWidth, maxHeight);
        this.setCanvasSize(cssWidth, cssHeight, scale);
        const [bufferWidth, bufferHeight] = this.gl.drawingBufferSize();
        if (bufferWidth < this.canvas.width || bufferHeight < this.canvas.height) {
            scale = fitCanvasScale(cssWidth, cssHeight, scale, bufferWidth, bufferHeight);
            this.setCanvasSize(cssWidth, cssHeight, scale);
        }
        this.scale = scale;
        this.fittedDpr = dpr;
    }

    private setCanvasSize(cssWidth: number, cssHeight: number, scale: number): void {
        // Floor, so a reduced scale never rounds up past the limit.
        const width = Math.max(1, Math.floor(cssWidth * scale + 1e-6));
        const height = Math.max(1, Math.floor(cssHeight * scale + 1e-6));
        // Assigning width/height reallocates the drawing buffer, so only on change.
        if (this.canvas.width !== width) this.canvas.width = width;
        if (this.canvas.height !== height) this.canvas.height = height;
    }

    /** L.Renderer reprojects its paths here; projection happens in `redraw`. */
    _onZoomEnd(): void {}

    getEvents(): { [name: string]: L.LeafletEventHandlerFn } {
        const events = rendererProto.getEvents.call(this);
        // Panning far enough would reveal area outside the padded canvas
        // (L.Canvas leaves it empty until the pan ends). A GPU redraw is
        // cheap enough to refresh the canvas as soon as that happens.
        events.move = this.onMapMove;
        return events;
    }

    // ---- Drawing -------------------------------------------------------------

    /** Project all markers, update the atlas if needed and draw them. */
    private redraw(): void {
        const self = this as unknown as RendererInternals;
        const map = self._map;
        const bounds = self._bounds;
        if (!map || !bounds) return;
        if (this.redrawRequest !== null) {
            L.Util.cancelAnimFrame(this.redrawRequest);
            this.redrawRequest = null;
        }

        // The device pixel ratio changed (window moved to another screen,
        // browser zoom) since the canvas was sized: size it again first.
        if ((window.devicePixelRatio || 1) !== this.fittedDpr) {
            const size = bounds.getSize();
            this.resizeCanvas(size.x, size.y);
        }

        const markers = [...this.markers];
        const count = markers.length;
        // Device pixels of the canvas per CSS pixel; also the atlas resolution,
        // so atlas texels map 1:1 onto canvas pixels.
        const dpr = this.scale;
        this.ensureCapacity(count);

        // Project to layer points (stable while panning) for hit testing.
        let maxSize = 0;
        for (let i = 0; i < count; i++) {
            const point = map.latLngToLayerPoint(markers[i].getLatLng());
            this.layerPoints[2 * i] = point.x;
            this.layerPoints[2 * i + 1] = point.y;
            maxSize = Math.max(maxSize, markers[i].markerStyle.size);
        }
        this.drawn = markers;
        this.hitReach = maxSize / 2;
        this.hitGrid = buildHitGrid(this.layerPoints, count, HIT_GRID_CELL);

        if (this.contextLost || this.gl.isContextLost()) return;

        const atlas = this.ensureAtlas(markers, dpr);
        if (!atlas) return;
        for (let i = 0; i < count; i++) {
            this.cellIndices[i] = atlas.cells.get(markerAppearanceKey(markers[i].markerStyle)) ?? 0;
        }
        const min = bounds.min!;
        layerPointsToCanvasPixels(this.layerPoints, count, min.x, min.y, dpr, this.canvasPixels);
        buildInstanceData(this.canvasPixels, this.cellIndices, count, atlas.layout, this.instances);

        this.gl.draw({
            instances: this.instances,
            count,
            width: this.canvas.width,
            height: this.canvas.height,
            cellSize: atlas.layout.cellSize,
            cellUv: [atlas.layout.cellSize / atlas.layout.width, atlas.layout.cellSize / atlas.layout.height],
        });
    }

    /** Grow the per-marker buffers (geometrically) to hold `count` markers. */
    private ensureCapacity(count: number): void {
        if (this.drawnCapacity() >= count) return;
        const capacity = Math.max(count, this.drawnCapacity() * 2, 64);
        this.layerPoints = new Float64Array(capacity * 2);
        this.canvasPixels = new Float64Array(capacity * 2);
        this.cellIndices = new Uint16Array(capacity);
        this.instances = new Float32Array(capacity * 4);
    }

    private drawnCapacity(): number {
        return this.cellIndices.length;
    }

    /**
     * Return an atlas holding every appearance in `markers`, rebuilding it
     * when one is missing (a new type color or icon, a loaded icon, a new
     * marker size or opacity) or the device pixel ratio changed. Rebuilding
     * keeps only the appearances in use, so the atlas cannot grow without bound.
     */
    private ensureAtlas(markers: WebGLLocationMarker[], dpr: number): MarkerAtlas | null {
        const current = this.atlas;
        let complete = current !== null && current.dpr === dpr;
        if (complete) {
            for (const marker of markers) {
                if (!current!.cells.has(markerAppearanceKey(marker.markerStyle))) {
                    complete = false;
                    break;
                }
            }
        }
        if (complete) return current;

        const styles = new Map<string, LocationMarkerStyle>();
        for (const marker of markers) {
            const key = markerAppearanceKey(marker.markerStyle);
            if (!styles.has(key)) styles.set(key, marker.markerStyle);
        }
        if (!styles.size) return current;
        try {
            this.atlas = rasterizeAtlas([...styles.values()], dpr, this.gl.maxTextureSize);
        } catch {
            return null; // e.g. absurd marker sizes; draw nothing rather than throw every frame
        }
        this.gl.setAtlas(this.atlas.canvas);
        return this.atlas;
    }

    // ---- Events ----------------------------------------------------------------

    private onMapMove(): void {
        const self = this as unknown as RendererInternals;
        const map = self._map as L.Map & MapInternals;
        if (!map || map._animatingZoom || !self._bounds) return;
        const size = map.getSize();
        const topLeft = map.containerPointToLayerPoint([0, 0]);
        const bottomRight = map.containerPointToLayerPoint(size);
        if (!self._bounds.contains(topLeft) || !self._bounds.contains(bottomRight)) {
            self._update();
        }
    }

    private onClick(e: MouseEvent): void {
        const self = this as unknown as RendererInternals;
        const map = self._map as L.Map & MapInternals;
        if (!map) return;
        const marker = this.markerAtLayerPoint(map.mouseEventToLayerPoint(e));
        // A click that ends a drag is not a click on the marker.
        const isClick = e.type === 'click' || e.type === 'preclick';
        const target = marker && (!isClick || !map._draggableMoved(marker)) ? marker : null;
        map._fireDOMEvent(e, e.type, target ? [target] : false);
    }

    private onMouseMove(e: MouseEvent): void {
        const self = this as unknown as RendererInternals;
        const map = self._map as L.Map & MapInternals;
        if (!map || map.dragging?.moving?.() || map._animatingZoom) return;
        if (this.hoverThrottled) return;

        const candidate = this.markerAtLayerPoint(map.mouseEventToLayerPoint(e));
        if (candidate !== this.hovered) {
            this.onMouseOut(e);
            if (candidate) {
                L.DomUtil.addClass(this.canvas, 'leaflet-interactive'); // pointer cursor
                map._fireDOMEvent(e, 'mouseover', [candidate]);
                this.hovered = candidate;
            }
        }
        map._fireDOMEvent(e, e.type, this.hovered ? [this.hovered] : false);

        this.hoverThrottled = true;
        this.hoverTimer = setTimeout(() => {
            this.hoverThrottled = false;
            this.hoverTimer = null;
        }, HOVER_THROTTLE_MS);
    }

    private onMouseOut(e: MouseEvent): void {
        const self = this as unknown as RendererInternals;
        const map = self._map as L.Map & MapInternals;
        const hovered = this.hovered;
        if (!hovered || !map) return;
        L.DomUtil.removeClass(this.canvas, 'leaflet-interactive');
        map._fireDOMEvent(e, 'mouseout', [hovered]);
        this.hovered = null;
        this.hoverThrottled = false;
    }

    /** Arrow functions: added and removed as DOM listeners. */
    private onContextLost = (event: Event) => {
        // preventDefault() tells the browser we will handle a restore.
        event.preventDefault();
        this.contextLost = true;
        if (this.redrawRequest !== null) L.Util.cancelAnimFrame(this.redrawRequest);
        this.redrawRequest = null;
    };

    private onContextRestored = () => {
        this.contextLost = false;
        // All GPU objects are gone; rebuild them and re-rasterize the atlas.
        this.atlas = null;
        if (this.gl.restore()) this.redraw();
    };
}
