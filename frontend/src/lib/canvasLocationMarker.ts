import L from 'leaflet';

/**
 * Map markers drawn on a shared `<canvas>` instead of as DOM elements.
 *
 * Each `L.Marker` with a `divIcon` is its own little DOM tree (wrapper div,
 * styled div, SVG, path) that the browser must create, style, lay out and
 * paint. With a few hundred locations that per-marker DOM was the largest
 * remaining cost of opening the map, and it grew linearly with every
 * location. Drawing all markers into one canvas through Leaflet's canvas
 * renderer removes the per-marker DOM entirely, while Leaflet still provides
 * click handling, the hover cursor, zoom animation and high-DPI scaling.
 *
 * The drawing reproduces the previous HTML markers: a colored circle
 * (unvisited) or rounded square (visited) with a 2px white border, a soft
 * drop shadow and the type's icon in white at 60% of the inner size.
 *
 * The map now draws markers with WebGL (`webglMarkerLayer`) and uses this
 * 2D renderer only where WebGL is unavailable. {@link drawLocationMarker}
 * remains the single definition of how a marker looks: the WebGL layer
 * rasterizes its texture atlas with it.
 */

/** Everything that determines how a location marker looks. */
export interface LocationMarkerStyle {
    /** Fill color (the location type's color). */
    color: string;
    /** Visited locations are drawn as rounded squares, others as circles. */
    visited: boolean;
    /** Outer width/height in CSS pixels, border included. */
    size: number;
    /** 0..1 opacity for the whole marker. */
    opacity: number;
    /** SVG path data (24x24 viewBox) of the type icon, or '' for none. */
    iconPath: string;
}

/** Border width, matching the old `border: 2px solid #fff`. */
const BORDER_WIDTH = 2;
/** Corner radius of visited (square) markers, matching `border-radius: 2px`. */
const SQUARE_RADIUS = 2;
/** Extra pixels around the marker that the shadow can paint into. */
export const MARKER_SHADOW_EXTENT = 3;

const iconPathCache = new Map<string, Path2D>();

/** Parse (once) and return the `Path2D` for SVG path data, if supported. */
function getIconPath2D(pathData: string): Path2D | null {
    if (!pathData || typeof Path2D === 'undefined') return null;
    let path = iconPathCache.get(pathData);
    if (!path) {
        path = new Path2D(pathData);
        iconPathCache.set(pathData, path);
    }
    return path;
}

/** Trace a rounded rectangle (portable alternative to `ctx.roundRect`). */
function traceRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
}

/**
 * Draw one location marker centered on `(x, y)`.
 *
 * Exported separately from the Leaflet layer so it can be unit-tested with
 * a recording context.
 */
export function drawLocationMarker(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    style: LocationMarkerStyle,
): void {
    const { size, color, visited, opacity, iconPath } = style;
    const half = size / 2;
    const outerRadius = visited ? SQUARE_RADIUS : half;

    ctx.save();
    ctx.globalAlpha = opacity;

    // White outer shape (the border), carrying the drop shadow
    // (equivalent of `box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3)`).
    ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;
    traceRoundedRect(ctx, x - half, y - half, size, size, outerRadius);
    ctx.fillStyle = '#fff';
    ctx.fill();

    // Colored body inside the border, without a shadow of its own.
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const inner = size - BORDER_WIDTH * 2;
    traceRoundedRect(
        ctx,
        x - half + BORDER_WIDTH,
        y - half + BORDER_WIDTH,
        inner,
        inner,
        visited ? Math.max(0, outerRadius - BORDER_WIDTH) : inner / 2,
    );
    ctx.fillStyle = color;
    ctx.fill();

    // Type icon: 24x24 viewBox scaled to 60% of the area inside the border
    // (as the old `width: 60%` SVG inside a border-box div), centered.
    const icon = getIconPath2D(iconPath);
    if (icon) {
        const iconSize = inner * 0.6;
        ctx.translate(x - iconSize / 2, y - iconSize / 2);
        ctx.scale(iconSize / 24, iconSize / 24);
        ctx.fillStyle = '#fff';
        ctx.fill(icon);
    }

    ctx.restore();
}

/** Leaflet internals of `L.CircleMarker` / `L.Canvas` that this class uses. */
interface CircleMarkerInternals {
    _renderer: { _drawing?: boolean; _ctx: CanvasRenderingContext2D };
    _point: L.Point;
    _empty(): boolean;
    _clickTolerance(): number;
}

/**
 * A canvas-rendered location marker.
 *
 * Built on `L.CircleMarker`, whose canvas rendering, hit testing and
 * redraw scheduling we reuse; only the drawing and the hit area (a square
 * covering the marker) are replaced. Must be added with a canvas renderer
 * (`{ renderer: L.canvas() }`).
 */
export class LocationCanvasMarker extends L.CircleMarker {
    markerStyle: LocationMarkerStyle;

    constructor(latlng: L.LatLngExpression, style: LocationMarkerStyle, options: L.CircleMarkerOptions = {}) {
        super(latlng, {
            ...options,
            // The radius only sizes the area Leaflet redraws for this marker,
            // so include the shadow.
            radius: style.size / 2 + MARKER_SHADOW_EXTENT,
            stroke: false,
            fill: false,
            interactive: true,
        });
        this.markerStyle = style;
    }

    /** Change how the marker looks and schedule a redraw. */
    setMarkerStyle(style: LocationMarkerStyle): this {
        this.markerStyle = style;
        // setRadius() redraws; it also grows the redraw area if the size changed.
        this.setRadius(style.size / 2 + MARKER_SHADOW_EXTENT);
        return this;
    }

    /** Called by Leaflet's canvas renderer while it draws its layers. */
    _updatePath(): void {
        const self = this as unknown as CircleMarkerInternals;
        if (!self._renderer._drawing || self._empty()) return;
        drawLocationMarker(self._renderer._ctx, self._point.x, self._point.y, this.markerStyle);
    }

    /** Hit test: the marker's square bounding box (plus click tolerance). */
    _containsPoint(point: L.Point): boolean {
        const self = this as unknown as CircleMarkerInternals;
        const reach = this.markerStyle.size / 2 + self._clickTolerance();
        return Math.abs(point.x - self._point.x) <= reach && Math.abs(point.y - self._point.y) <= reach;
    }
}
