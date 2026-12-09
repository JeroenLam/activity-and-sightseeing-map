import { describe, expect, it } from 'vitest';
import { createMarkerGLRenderer } from '@/lib/webglMarkerProgram';

/**
 * The GPU program against a fake WebGL context that records calls
 * (happy-dom has no WebGL). Covers the bookkeeping around the draw call,
 * in particular that drawing always covers the drawing buffer the browser
 * actually allocated.
 */

type Call = [string, ...unknown[]];

/** A WebGL 1 context with instancing whose drawing buffer is `bufferWidth` x `bufferHeight`. */
function fakeGL(bufferWidth: number, bufferHeight: number) {
    const calls: Call[] = [];
    const constants: Record<string, number> = {
        MAX_TEXTURE_SIZE: 1, MAX_VIEWPORT_DIMS: 2, MAX_RENDERBUFFER_SIZE: 3,
    };
    const parameters: Record<number, unknown> = { 1: 16384, 2: new Int32Array([8192, 4096]), 3: 16384 };
    const gl = new Proxy({} as Record<string, unknown>, {
        get(_target, prop: string) {
            if (prop in constants) return constants[prop];
            if (prop === 'drawingBufferWidth') return bufferWidth;
            if (prop === 'drawingBufferHeight') return bufferHeight;
            if (prop === 'getParameter') return (p: number) => parameters[p];
            if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return () => true;
            if (prop === 'getAttribLocation') return () => 0;
            if (prop === 'isContextLost') return () => false;
            if (prop === 'getExtension') {
                return (name: string) => (name === 'ANGLE_instanced_arrays'
                    ? {
                        vertexAttribDivisorANGLE: () => {},
                        drawArraysInstancedANGLE: (...args: unknown[]) => calls.push(['drawInstanced', ...args]),
                    }
                    : null);
            }
            if (/^[A-Z_0-9]+$/.test(prop)) return 0; // other GL enums
            return (...args: unknown[]) => {
                calls.push([prop, ...args]);
                return {}; // created shaders, programs, buffers, locations
            };
        },
    });
    const canvas = { getContext: (type: string) => (type === 'webgl' ? gl : null) } as unknown as HTMLCanvasElement;
    return { canvas, calls };
}

const params = (width: number, height: number) => ({
    instances: new Float32Array([10, 20, 0, 0]),
    count: 1,
    width,
    height,
    cellSize: 32,
    cellUv: [0.5, 0.5] as [number, number],
});

describe('createMarkerGLRenderer', () => {
    it('reports the largest canvas the GPU can render to', () => {
        const { canvas } = fakeGL(100, 100);
        const renderer = createMarkerGLRenderer(canvas)!;
        // min(MAX_VIEWPORT_DIMS, MAX_RENDERBUFFER_SIZE) per side.
        expect(renderer.maxCanvasSize).toEqual([8192, 4096]);
        expect(renderer.drawingBufferSize()).toEqual([100, 100]);
    });

    it('sets the viewport to the allocated drawing buffer, not the requested canvas size', () => {
        // Regression: with a buffer smaller than the canvas, a canvas-sized
        // viewport drew the markers shifted and shrunk.
        const { canvas, calls } = fakeGL(700, 400);
        const renderer = createMarkerGLRenderer(canvas)!;
        renderer.setAtlas({} as HTMLCanvasElement);
        renderer.draw(params(1000, 600));

        expect(calls.filter(([name]) => name === 'viewport')).toEqual([['viewport', 0, 0, 700, 400]]);
        // Positions stay in canvas pixels: the shader maps them with the canvas size.
        expect(calls).toContainEqual(['uniform2f', {}, 1000, 600]);
        expect(calls.some(([name]) => name === 'drawInstanced')).toBe(true);
    });
});
