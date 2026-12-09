import { storeToRefs } from 'pinia';
import { useUiModeStore } from '@/stores/uiMode';

/**
 * Reactive access to the current interface mode for components.
 *
 * ```ts
 * const { isMobile } = useUiMode();
 * ```
 *
 * `mode` / `isMobile` reflect what is rendered (setting or detection);
 * `preference` is the user's setting (`auto` | `mobile` | `desktop`).
 * Purely presentational differences should prefer CSS on
 * `[data-ui="mobile"]`; use this when the markup itself differs.
 */
export function useUiMode() {
    const store = useUiModeStore();
    const { mode, isMobile, preference, detected } = storeToRefs(store);
    return { mode, isMobile, preference, detected, setPreference: store.setPreference };
}
