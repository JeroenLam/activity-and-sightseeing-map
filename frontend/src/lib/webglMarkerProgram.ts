/**
 * The GPU half of the WebGL marker layer: one shader program that draws all
 * markers as textured, instanced quads in a single draw call.
 *
 * Every marker is the same quad (two triangles, `a_corner` 0..1), stretched
 * to one atlas cell and placed at the marker's center. Per marker the GPU
 * only receives four floats (`a_instance`): the center in canvas device
 * pixels and the top-left texture coordinate of its atlas cell (see
 * `markerAtlas`). Everything else (cell size, canvas size) is a uniform.
 *
 * Works with WebGL 2 (instancing is core) and with WebGL 1 plus the
 * `ANGLE_instanced_arrays` extension, which virtually every WebGL 1
 * implementation has. If neither is available, or the shaders do not
 * compile, {@link createMarkerGLRenderer} returns `null` and the map falls
 * back to the 2D canvas renderer.
 *
 * Colors are premultiplied end to end: the atlas canvas is uploaded with
 * `UNPACK_PREMULTIPLY_ALPHA_WEBGL`, blended with `ONE, ONE_MINUS_SRC_ALPHA`
 * and composited by the browser as a premultiplied canvas, which is how a
 * 2D canvas stores and composites its pixels too.
 *
 * Kept separate from the Leaflet layer so tests (which run in happy-dom,
 * without WebGL) can replace it with a stub and still exercise the layer.
 */

type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** Uniform inputs of one frame. */
export interface MarkerDrawParams {
    /** `count` x [centerX, centerY, u0, v0], see `buildInstanceData`. */
    instances: Float32Array;
    count: number;
    /**
     * Canvas size (`canvas.width` / `canvas.height`) that the marker centers
     * in `instances` and `cellSize` are measured against. The browser may
     * give the canvas a smaller drawing buffer than that (see
     * {@link MarkerGLRenderer.drawingBufferSize}); drawing then still lands
     * in the right place, at the lower resolution.
     */
    width: number;
    height: number;
    /** Atlas cell edge in device pixels (= texels). */
    cellSize: number;
    /** Atlas cell edge in texture coordinates, x and y. */
    cellUv: [number, number];
}

export interface MarkerGLRenderer {
    /** The largest texture side the GPU accepts, bounding the atlas size. */
    readonly maxTextureSize: number;
    /**
     * The largest canvas (drawing buffer) width and height the GPU can render
     * to: the smaller of `MAX_VIEWPORT_DIMS` and `MAX_RENDERBUFFER_SIZE`.
     */
    readonly maxCanvasSize: readonly [number, number];
    /**
     * The drawing buffer size the browser actually allocated. It can be
     * smaller than the canvas' `width`/`height` when those exceed what the
     * browser allows (browsers also cap the total pixel count), in which case
     * the buffer is stretched over the canvas.
     */
    drawingBufferSize(): [number, number];
    /** Upload a new atlas (a rasterized 2D canvas). */
    setAtlas(atlas: HTMLCanvasElement): void;
    /** Clear the canvas and draw the markers. */
    draw(params: MarkerDrawParams): void;
    /** True while the context is lost; drawing is then skipped. */
    isContextLost(): boolean;
    /**
     * Recreate all GPU resources after `webglcontextrestored` (they are all
     * gone after a loss), re-uploading the last atlas. False if that failed.
     */
    restore(): boolean;
    /**
     * Free GPU resources and release the context right away instead of at
     * garbage collection (browsers cap the number of live contexts). The
     * renderer is unusable afterwards.
     */
    dispose(): void;
}

const VERTEX_SHADER = `
attribute vec2 a_corner;
attribute vec4 a_instance;
uniform vec2 u_canvasSize;
uniform float u_cellSize;
uniform vec2 u_cellUv;
varying vec2 v_uv;
void main() {
    vec2 px = a_instance.xy + (a_corner - 0.5) * u_cellSize;
    vec2 clip = px / u_canvasSize * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    v_uv = a_instance.zw + a_corner * u_cellUv;
}`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_atlas;
varying vec2 v_uv;
void main() {
    gl_FragColor = texture2D(u_atlas, v_uv);
}`;

/** Instancing calls, from WebGL 2 or the WebGL 1 extension. */
interface Instancing {
    divisor(index: number, divisor: number): void;
    drawQuads(count: number): void;
}

function getInstancing(gl: GL): Instancing | null {
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        return {
            divisor: (i, d) => gl.vertexAttribDivisor(i, d),
            drawQuads: (n) => gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n),
        };
    }
    const ext = gl.getExtension('ANGLE_instanced_arrays');
    if (!ext) return null;
    return {
        divisor: (i, d) => ext.vertexAttribDivisorANGLE(i, d),
        drawQuads: (n) => ext.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 6, n),
    };
}

function compile(gl: GL, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

/** GPU objects that must be recreated after a context loss. */
interface Resources {
    program: WebGLProgram;
    instancing: Instancing;
    cornerBuffer: WebGLBuffer;
    instanceBuffer: WebGLBuffer;
    texture: WebGLTexture;
    aCorner: number;
    aInstance: number;
    uCanvasSize: WebGLUniformLocation;
    uCellSize: WebGLUniformLocation;
    uCellUv: WebGLUniformLocation;
}

function createResources(gl: GL): Resources | null {
    const instancing = getInstancing(gl);
    if (!instancing) return null;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return null;
    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return null;

    const cornerBuffer = gl.createBuffer();
    const instanceBuffer = gl.createBuffer();
    const texture = gl.createTexture();
    const uCanvasSize = gl.getUniformLocation(program, 'u_canvasSize');
    const uCellSize = gl.getUniformLocation(program, 'u_cellSize');
    const uCellUv = gl.getUniformLocation(program, 'u_cellUv');
    if (!cornerBuffer || !instanceBuffer || !texture || !uCanvasSize || !uCellSize || !uCellUv) return null;

    // Two triangles covering the unit square.
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);

    gl.bindTexture(gl.TEXTURE_2D, texture);
    // Cells are drawn texel-aligned, so LINEAR only matters during zoom
    // animations; CLAMP_TO_EDGE makes non-power-of-two atlases legal in WebGL 1.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    return {
        program,
        instancing,
        cornerBuffer,
        instanceBuffer,
        texture,
        aCorner: gl.getAttribLocation(program, 'a_corner'),
        aInstance: gl.getAttribLocation(program, 'a_instance'),
        uCanvasSize,
        uCellSize,
        uCellUv,
    };
}

function getContext(canvas: HTMLCanvasElement): GL | null {
    const attributes: WebGLContextAttributes = {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false, // quads are pixel-aligned; the atlas is already anti-aliased
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
    };
    try {
        return (canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null)
            ?? (canvas.getContext('webgl', attributes) as WebGLRenderingContext | null);
    } catch {
        return null;
    }
}

/**
 * Set up WebGL drawing on `canvas`, or return `null` if this browser or
 * GPU cannot (no WebGL, no instancing, shader errors).
 */
export function createMarkerGLRenderer(canvas: HTMLCanvasElement): MarkerGLRenderer | null {
    const gl = getContext(canvas);
    if (!gl) return null;
    let res = createResources(gl);
    if (!res) return null;
    const maxTextureSize = Math.min(Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 2048, 8192);
    const viewportDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
    const renderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    const maxCanvasSize: [number, number] = [
        Math.min(Number(viewportDims?.[0]) || 4096, renderbufferSize),
        Math.min(Number(viewportDims?.[1]) || 4096, renderbufferSize),
    ];
    let atlas: HTMLCanvasElement | null = null;
    let instanceCapacity = 0;

    function uploadAtlas() {
        if (!res || !atlas) return;
        gl!.bindTexture(gl!.TEXTURE_2D, res.texture);
        gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, atlas);
    }

    return {
        maxTextureSize,
        maxCanvasSize,
        drawingBufferSize: () => [gl.drawingBufferWidth, gl.drawingBufferHeight],
        setAtlas(canvasAtlas) {
            atlas = canvasAtlas;
            if (!gl.isContextLost()) uploadAtlas();
        },
        draw(params) {
            if (!res || gl.isContextLost()) return;
            const r = res;
            // Always cover the whole drawing buffer. Using the canvas size here
            // would, whenever the browser allocated a smaller buffer, map the
            // markers onto a viewport larger than the buffer: they ended up
            // shifted towards the top of the map and scaled down, and moved
            // relative to the map on every redraw (pan or zoom). Positions are
            // in canvas pixels (u_canvasSize), so they stay correct either way.
            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (!params.count || !atlas) return;

            gl.useProgram(r.program);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

            gl.bindBuffer(gl.ARRAY_BUFFER, r.cornerBuffer);
            gl.enableVertexAttribArray(r.aCorner);
            gl.vertexAttribPointer(r.aCorner, 2, gl.FLOAT, false, 0, 0);
            r.instancing.divisor(r.aCorner, 0);

            gl.bindBuffer(gl.ARRAY_BUFFER, r.instanceBuffer);
            const data = params.instances.subarray(0, params.count * 4);
            if (data.length > instanceCapacity) {
                // Grow geometrically so adding markers one by one stays cheap.
                instanceCapacity = Math.max(data.length, instanceCapacity * 2);
                gl.bufferData(gl.ARRAY_BUFFER, instanceCapacity * 4, gl.DYNAMIC_DRAW);
            }
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
            gl.enableVertexAttribArray(r.aInstance);
            gl.vertexAttribPointer(r.aInstance, 4, gl.FLOAT, false, 0, 0);
            r.instancing.divisor(r.aInstance, 1);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, r.texture);
            gl.uniform2f(r.uCanvasSize, params.width, params.height);
            gl.uniform1f(r.uCellSize, params.cellSize);
            gl.uniform2f(r.uCellUv, params.cellUv[0], params.cellUv[1]);

            r.instancing.drawQuads(params.count);
        },
        isContextLost: () => gl.isContextLost(),
        restore() {
            res = createResources(gl);
            instanceCapacity = 0;
            uploadAtlas();
            return res !== null;
        },
        dispose() {
            if (!res || gl.isContextLost()) return;
            gl.deleteBuffer(res.cornerBuffer);
            gl.deleteBuffer(res.instanceBuffer);
            gl.deleteTexture(res.texture);
            gl.deleteProgram(res.program);
            res = null;
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        },
    };
}
