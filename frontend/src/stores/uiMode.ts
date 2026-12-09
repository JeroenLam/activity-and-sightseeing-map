import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import {
    detectUiMode,
    isUiModePreference,
    readDeviceSignals,
    resolveUiMode,
    type UiMode,
    type UiModePreference,
} from '@/lib/deviceDetection';

/** localStorage key holding the user's interface preference for this device. */
export const UI_MODE_STORAGE_KEY = 'uiMode';

/**
 * Key used by the earlier, reverted desktop/mobile header toggle (it stored
 * `'desktop' | 'mobile'` in the theme store). Its value was never a deliberate
 * choice for most users (it defaulted to `'desktop'`), so it is discarded
 * rather than migrated.
 */
const LEGACY_LAYOUT_MODE_KEY = 'layoutMode';

/** Root attribute that CSS and components react to: `<html data-ui="mobile">`. */
export const UI_MODE_ATTRIBUTE = 'data-ui';

function readStoredPreference(): UiModePreference {
    try {
        const stored = localStorage.getItem(UI_MODE_STORAGE_KEY);
        return isUiModePreference(stored) ? stored : 'auto';
    } catch {
        return 'auto';
    }
}

function storePreference(preference: UiModePreference) {
    try {
        if (preference === 'auto') localStorage.removeItem(UI_MODE_STORAGE_KEY);
        else localStorage.setItem(UI_MODE_STORAGE_KEY, preference);
        localStorage.removeItem(LEGACY_LAYOUT_MODE_KEY);
    } catch {
        // Storage can be unavailable (private mode); the choice then lasts for the session.
    }
}

/**
 * Interface mode (mobile vs desktop) for this device.
 *
 * - `preference` is the setting from the profile page: `auto`, `mobile` or
 *   `desktop`. It is stored per device in localStorage — like the theme —
 *   because the right interface depends on the device in hand, not on the
 *   account: forcing "mobile" on a phone should not force it on a laptop.
 * - `detected` is the heuristic guess from `lib/deviceDetection`. It is
 *   re-evaluated on resize, orientation change and pointer-capability changes
 *   (e.g. a tablet docking a keyboard/trackpad), throttled to one evaluation
 *   per animation frame.
 * - `mode` is what is rendered; it is mirrored to `<html data-ui="...">`.
 */
export const useUiModeStore = defineStore('uiMode', () => {
    const preference = ref<UiModePreference>(readStoredPreference());
    const detected = ref<UiMode>(detectUiMode(readDeviceSignals()));
    const mode = computed<UiMode>(() => resolveUiMode(preference.value, detected.value));
    const isMobile = computed(() => mode.value === 'mobile');

    function setPreference(next: UiModePreference) {
        if (!isUiModePreference(next)) return;
        preference.value = next;
        storePreference(next);
    }

    /** Re-runs device detection; called on viewport/pointer changes. */
    function refreshDetection() {
        detected.value = detectUiMode(readDeviceSignals());
    }

    function apply() {
        const root = document.documentElement;
        root.setAttribute(UI_MODE_ATTRIBUTE, mode.value);
        // Clean up classes from the earlier, reverted layout toggle.
        root.classList.remove('layout-mobile', 'layout-desktop');
    }

    apply();
    watch(mode, apply);

    // --- Automatic re-evaluation -------------------------------------------
    let frame: number | null = null;
    function scheduleRefresh() {
        if (frame !== null) return;
        const run = () => {
            frame = null;
            refreshDetection();
        };
        if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(run);
        else run();
    }

    const pointerQueries = typeof window.matchMedia === 'function'
        ? ['(pointer: coarse)', '(any-pointer: fine)'].map((q) => window.matchMedia(q))
        : [];

    window.addEventListener('resize', scheduleRefresh);
    window.addEventListener('orientationchange', scheduleRefresh);
    pointerQueries.forEach((mql) => mql.addEventListener?.('change', scheduleRefresh));

    /** Removes the window listeners (the app keeps them for its lifetime; tests call this). */
    function dispose() {
        window.removeEventListener('resize', scheduleRefresh);
        window.removeEventListener('orientationchange', scheduleRefresh);
        pointerQueries.forEach((mql) => mql.removeEventListener?.('change', scheduleRefresh));
        if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
        frame = null;
    }

    return { preference, detected, mode, isMobile, setPreference, refreshDetection, dispose };
});
