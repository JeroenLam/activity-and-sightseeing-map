import { drawLocationMarker, MARKER_SHADOW_EXTENT, type LocationMarkerStyle } from '@/lib/canvasLocationMarker';

/**
 * Texture atlas of rasterized location markers, for the WebGL marker layer.
 *
 * A map shows hundreds or thousands of markers but only a handful of
 * distinct *appearances*: one per location type (color + icon) and visited
 * state, at the single marker size and opacities chosen in the settings.
 * Instead of drawing every marker, each distinct appearance is drawn once,
 * with the very same {@link drawLocationMarker} the 2D canvas fallback uses,
 * into one cell of an offscreen 2D canvas at the screen's device pixel
 * ratio. The GPU then copies cells of that atlas to every marker position.
 * Reusing the 2D drawing code is what keeps both renderers pixel-identical
 * (shadow, anti-aliasing, icon) without re-implementing the shapes in GLSL.
 *
 * All cells have the same size (the marker size plus room for the shadow),
 * so the layout is a plain grid. The opacity is baked into the cell rather
 * than applied per instance in the shader: `drawLocationMarker` applies it
 * to the border and the body separately (the white border shows through a
 * translucent body), which a single multiply afterwards could not reproduce.
 *
 * The functions computing keys and the layout are pure and unit-tested; only
 * {@link rasterizeAtlas} needs a real 2D canvas.
 */

/**
 * Transparent margin (CSS pixels) around the marker in each cell. It must
 * hold the drop shadow (blur 3, offset 1, see `drawLocationMarker`); one
 * pixel more keeps neighbouring cells from ever touching.
 */
export const ATLAS_CELL_MARGIN = MARKER_SHADOW_EXTENT + 2;

/** The parts of a marker style that determine its pixels. */
export function markerAppearanceKey(style: LocationMarkerStyle): string {
    return [style.color, style.visited ? 'v' : 'u', style.size, style.opacity, style.iconPath].join('|');
}

/**
 * Width and height in device pixels of one atlas cell, for markers of
 * `size` CSS pixels at device pixel ratio `dpr`.
 *
 * The result is always even, so a cell's center falls on a pixel corner:
 * a marker centered on a whole device pixel then maps every texel of its
 * cell onto exactly one screen pixel, keeping it as sharp as when drawn
 * directly.
 */
export function atlasCellSize(size: number, dpr: number): number {
    const px = Math.ceil((size + 2 * ATLAS_CELL_MARGIN) * dpr);
    return px % 2 === 0 ? px : px + 1;
}

/** How cells are arranged in the atlas texture. */
export interface AtlasLayout {
    /** Cell width and height in texels. */
    cellSize: number;
    columns: number;
    rows: number;
    /** Texture size in texels. */
    width: number;
    height: number;
}

/**
 * Arrange `count` square cells of `cellSize` texels in a grid that fits in
 * a `maxTextureSize` texture, as close to square as possible (so neither
 * side hits the GPU's texture size limit early).
 *
 * Throws if the cells cannot fit, which only happens with absurd sizes:
 * a 4096 texture holds over 1,000 cells of 120 texels.
 */
export function layoutAtlas(count: number, cellSize: number, maxTextureSize: number): AtlasLayout {
    const n = Math.max(1, count);
    const maxColumns = Math.floor(maxTextureSize / cellSize);
    if (maxColumns < 1) throw new Error(`Marker cell of ${cellSize}px exceeds the max texture size`);
    const columns = Math.min(maxColumns, Math.ceil(Math.sqrt(n)));
    const rows = Math.ceil(n / columns);
    if (rows * cellSize > maxTextureSize) throw new Error(`${count} marker cells do not fit in one texture`);
    return { cellSize, columns, rows, width: columns * cellSize, height: rows * cellSize };
}

/** Top-left texel of cell `index`. */
export function atlasCellOrigin(index: number, layout: AtlasLayout): [number, number] {
    return [(index % layout.columns) * layout.cellSize, Math.floor(index / layout.columns) * layout.cellSize];
}

/** The rasterized atlas and where each appearance lives in it. */
export interface MarkerAtlas {
    canvas: HTMLCanvasElement;
    layout: AtlasLayout;
    /** Appearance key ({@link markerAppearanceKey}) -> cell index. */
    cells: Map<string, number>;
    dpr: number;
}

/**
 * Draw every style in `styles` (one per distinct appearance) into a new
 * atlas canvas. All styles must share the same marker size.
 */
export function rasterizeAtlas(
    styles: LocationMarkerStyle[],
    dpr: number,
    maxTextureSize: number,
): MarkerAtlas {
    const size = styles[0]?.size ?? 0;
    const layout = layoutAtlas(styles.length, atlasCellSize(size, dpr), maxTextureSize);
    const canvas = document.createElement('canvas');
    canvas.width = layout.width;
    canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');

    const cells = new Map<string, number>();
    styles.forEach((style, index) => {
        const [x, y] = atlasCellOrigin(index, layout);
        ctx.save();
        // Clip to the cell so nothing (e.g. a shadow) can leak into a neighbour.
        ctx.beginPath();
        ctx.rect(x, y, layout.cellSize, layout.cellSize);
        ctx.clip();
        // Draw in CSS pixels, scaled to device pixels, centered in the cell.
        ctx.translate(x + layout.cellSize / 2, y + layout.cellSize / 2);
        ctx.scale(dpr, dpr);
        drawLocationMarker(ctx, 0, 0, style);
        ctx.restore();
        cells.set(markerAppearanceKey(style), index);
    });
    return { canvas, layout, cells, dpr };
}
