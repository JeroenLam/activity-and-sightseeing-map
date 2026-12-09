import { describe, expect, it } from 'vitest';
import {
    detectUiMode,
    isUiModePreference,
    readDeviceSignals,
    resolveUiMode,
    type DeviceWindow,
} from '@/lib/deviceDetection';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

describe('detectUiMode', () => {
    it('treats a phone in portrait as mobile', () => {
        expect(detectUiMode({ viewportWidth: 390, viewportHeight: 844, coarsePointer: true, anyFinePointer: false })).toBe('mobile');
    });

    it('keeps a phone in landscape on the mobile interface', () => {
        expect(detectUiMode({ viewportWidth: 844, viewportHeight: 390, coarsePointer: true, anyFinePointer: false })).toBe('mobile');
    });

    it('treats a desktop with a mouse as desktop', () => {
        expect(detectUiMode({ viewportWidth: 1440, viewportHeight: 900, coarsePointer: false, anyFinePointer: true })).toBe('desktop');
    });

    it('switches a narrowed desktop window to mobile', () => {
        expect(detectUiMode({ viewportWidth: 700, viewportHeight: 900, coarsePointer: false, anyFinePointer: true })).toBe('mobile');
    });

    it('gives a short but wide desktop window (with a mouse) the desktop interface', () => {
        expect(detectUiMode({ viewportWidth: 1200, viewportHeight: 500, coarsePointer: false, anyFinePointer: true })).toBe('desktop');
    });

    it('gives tablets in landscape the desktop interface', () => {
        expect(detectUiMode({ viewportWidth: 1180, viewportHeight: 820, coarsePointer: true, anyFinePointer: false })).toBe('desktop');
    });

    it('gives tablets in portrait at 768px the mobile interface', () => {
        expect(detectUiMode({ viewportWidth: 768, viewportHeight: 1024, coarsePointer: true })).toBe('mobile');
    });

    it('treats a touch laptop that also has a trackpad as desktop', () => {
        expect(detectUiMode({ viewportWidth: 1000, viewportHeight: 560, coarsePointer: true, anyFinePointer: true })).toBe('desktop');
    });

    it('prefers navigator.userAgentData.mobile over pointer media queries', () => {
        expect(detectUiMode({ viewportWidth: 900, viewportHeight: 420, uaDataMobile: true, coarsePointer: false })).toBe('mobile');
        expect(detectUiMode({ viewportWidth: 900, viewportHeight: 420, uaDataMobile: false, coarsePointer: true })).toBe('desktop');
    });

    it('falls back to the user agent string when no other signal is known', () => {
        expect(detectUiMode({ viewportWidth: 844, viewportHeight: 390, userAgent: IPHONE_UA })).toBe('mobile');
        expect(detectUiMode({ viewportWidth: 1000, viewportHeight: 560, userAgent: IPAD_UA })).toBe('desktop');
        expect(detectUiMode({ viewportWidth: 1000, viewportHeight: 560, userAgent: DESKTOP_UA })).toBe('desktop');
    });

    it('defaults to desktop when the viewport size is unknown', () => {
        expect(detectUiMode({ viewportWidth: 0, viewportHeight: 0 })).toBe('desktop');
    });
});

describe('resolveUiMode / isUiModePreference', () => {
    it('lets an explicit preference override detection', () => {
        expect(resolveUiMode('auto', 'mobile')).toBe('mobile');
        expect(resolveUiMode('auto', 'desktop')).toBe('desktop');
        expect(resolveUiMode('desktop', 'mobile')).toBe('desktop');
        expect(resolveUiMode('mobile', 'desktop')).toBe('mobile');
    });

    it('validates preference values', () => {
        expect(isUiModePreference('auto')).toBe(true);
        expect(isUiModePreference('mobile')).toBe(true);
        expect(isUiModePreference('desktop')).toBe(true);
        expect(isUiModePreference('tablet')).toBe(false);
        expect(isUiModePreference(null)).toBe(false);
    });
});

describe('readDeviceSignals', () => {
    function fakeWindow(overrides: Partial<DeviceWindow>, queries: Record<string, boolean> = {}): DeviceWindow {
        return {
            innerWidth: 390,
            innerHeight: 844,
            matchMedia: (query: string) => ({ matches: queries[query] ?? false }),
            navigator: { userAgent: IPHONE_UA },
            ...overrides,
        };
    }

    it('reads viewport, pointer media queries and user agent data', () => {
        const signals = readDeviceSignals(fakeWindow(
            { navigator: { userAgent: IPHONE_UA, userAgentData: { mobile: true } } },
            { '(pointer: coarse)': true },
        ));
        expect(signals).toEqual({
            viewportWidth: 390,
            viewportHeight: 844,
            coarsePointer: true,
            anyFinePointer: false,
            uaDataMobile: true,
            userAgent: IPHONE_UA,
        });
    });

    it('reports unknown signals as undefined when APIs are missing', () => {
        const signals = readDeviceSignals(fakeWindow({ matchMedia: undefined, navigator: undefined }));
        expect(signals.coarsePointer).toBeUndefined();
        expect(signals.anyFinePointer).toBeUndefined();
        expect(signals.uaDataMobile).toBeUndefined();
        expect(signals.userAgent).toBeUndefined();
    });

    it('treats a throwing matchMedia as unknown', () => {
        const signals = readDeviceSignals(fakeWindow({
            matchMedia: () => {
                throw new Error('unsupported');
            },
        }));
        expect(signals.coarsePointer).toBeUndefined();
    });
});
