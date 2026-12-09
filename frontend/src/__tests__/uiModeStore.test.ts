import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { UI_MODE_STORAGE_KEY, useUiModeStore } from '@/stores/uiMode';
import { useUiMode } from '@/composables/useUiMode';
import { emulateDevice } from './helpers/emulateDevice';

describe('ui mode store', () => {
    let store: ReturnType<typeof useUiModeStore> | null = null;

    beforeEach(() => {
        setActivePinia(createPinia());
        localStorage.clear();
        document.documentElement.removeAttribute('data-ui');
        document.documentElement.className = '';
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            cb(0);
            return 1;
        });
    });

    afterEach(() => {
        store?.dispose();
        store = null;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('detects a phone and marks the root element as mobile', () => {
        emulateDevice(390, 844, true);
        store = useUiModeStore();

        expect(store.preference).toBe('auto');
        expect(store.mode).toBe('mobile');
        expect(store.isMobile).toBe(true);
        expect(document.documentElement.getAttribute('data-ui')).toBe('mobile');
    });

    it('detects a desktop and marks the root element as desktop', () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();

        expect(store.mode).toBe('desktop');
        expect(document.documentElement.getAttribute('data-ui')).toBe('desktop');
    });

    it('lets the setting override detection and persists it', async () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();

        store.setPreference('mobile');
        await nextTick();

        expect(store.mode).toBe('mobile');
        expect(document.documentElement.getAttribute('data-ui')).toBe('mobile');
        expect(localStorage.getItem(UI_MODE_STORAGE_KEY)).toBe('mobile');

        store.setPreference('auto');
        await nextTick();

        expect(store.mode).toBe('desktop');
        expect(document.documentElement.getAttribute('data-ui')).toBe('desktop');
        expect(localStorage.getItem(UI_MODE_STORAGE_KEY)).toBeNull();
    });

    it('restores a stored preference on load', () => {
        emulateDevice(390, 844, true);
        localStorage.setItem(UI_MODE_STORAGE_KEY, 'desktop');
        store = useUiModeStore();

        expect(store.preference).toBe('desktop');
        expect(store.mode).toBe('desktop');
        expect(document.documentElement.getAttribute('data-ui')).toBe('desktop');
    });

    it('ignores invalid stored values and drops the legacy layout toggle', () => {
        emulateDevice(1440, 900, false);
        localStorage.setItem(UI_MODE_STORAGE_KEY, 'tablet');
        localStorage.setItem('layoutMode', 'mobile');
        document.documentElement.classList.add('layout-mobile');
        store = useUiModeStore();

        expect(store.preference).toBe('auto');
        expect(store.mode).toBe('desktop');
        expect(document.documentElement.classList.contains('layout-mobile')).toBe(false);

        store.setPreference('desktop');
        expect(localStorage.getItem('layoutMode')).toBeNull();
    });

    it('re-evaluates automatic mode when the viewport is resized', async () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();
        expect(store.mode).toBe('desktop');

        emulateDevice(600, 900, false);
        window.dispatchEvent(new Event('resize'));
        await nextTick();

        expect(store.mode).toBe('mobile');
        expect(document.documentElement.getAttribute('data-ui')).toBe('mobile');
    });

    it('keeps an explicit preference when the viewport changes', async () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();
        store.setPreference('desktop');

        emulateDevice(390, 844, true);
        window.dispatchEvent(new Event('orientationchange'));
        await nextTick();

        expect(store.detected).toBe('mobile');
        expect(store.mode).toBe('desktop');
    });

    it('stops reacting to resizes after dispose()', async () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();
        store.dispose();

        emulateDevice(390, 844, true);
        window.dispatchEvent(new Event('resize'));
        await nextTick();

        expect(store.mode).toBe('desktop');
    });

    it('exposes the mode through useUiMode()', async () => {
        emulateDevice(1440, 900, false);
        store = useUiModeStore();
        const { isMobile, mode, preference, setPreference } = useUiMode();

        expect(isMobile.value).toBe(false);
        setPreference('mobile');
        await nextTick();

        expect(preference.value).toBe('mobile');
        expect(mode.value).toBe('mobile');
        expect(isMobile.value).toBe(true);
    });
});
