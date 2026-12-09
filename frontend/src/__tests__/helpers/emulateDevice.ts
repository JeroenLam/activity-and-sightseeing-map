import { vi } from 'vitest';

/**
 * Test helper: makes device detection see a viewport of `width` x `height`
 * and a touch-only (`coarse`) or mouse-driven pointer. Restore with
 * `vi.restoreAllMocks()`.
 */
export function emulateDevice(width: number, height: number, coarse: boolean) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        matches: query === '(pointer: coarse)' ? coarse : query === '(any-pointer: fine)' ? !coarse : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList);
}
