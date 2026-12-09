/**
 * Device detection used to pick the initial interface (mobile or desktop).
 *
 * The decision itself (`detectUiMode`) is a pure function over a small set of
 * "signals" so it can be unit-tested without a browser. `readDeviceSignals`
 * collects those signals from a real `window`, tolerating browsers that lack
 * `matchMedia` or `navigator.userAgentData`.
 *
 * Heuristic, in order:
 *  1. A narrow viewport (<= MOBILE_MAX_VIEWPORT_WIDTH) always gets the mobile
 *     interface: the desktop sidebar + top navigation simply do not fit,
 *     whatever the device is (this also covers a narrowed desktop window).
 *  2. Otherwise a *phone-sized* screen (short side <= PHONE_MAX_SHORT_SIDE)
 *     gets the mobile interface when the device says it is mobile
 *     (`navigator.userAgentData.mobile`), when its only pointer is coarse
 *     (touch), or — when neither of those is available — when the user agent
 *     string looks like a phone. This keeps phones in landscape (e.g.
 *     844x390) on the mobile interface instead of flipping on rotation.
 *  3. Everything else — desktops, laptops, tablets in landscape — gets the
 *     desktop interface.
 */

/** The interface actually rendered. */
export type UiMode = 'mobile' | 'desktop';

/** What the user chose in the settings; `auto` defers to detection. */
export type UiModePreference = 'auto' | UiMode;

export const UI_MODE_PREFERENCES: readonly UiModePreference[] = ['auto', 'mobile', 'desktop'];

/** Viewports this wide or narrower always get the mobile interface (CSS px). */
export const MOBILE_MAX_VIEWPORT_WIDTH = 768;

/** Screens whose short side is at most this are considered phone-sized (CSS px). */
export const PHONE_MAX_SHORT_SIDE = 600;

/** User agents that identify phones (tablets such as iPad are deliberately excluded). */
const PHONE_USER_AGENT = /iPhone|iPod|Android.+Mobile|Windows Phone|IEMobile|BlackBerry|Opera Mini|Mobi/i;

/** Inputs to the detection heuristic; all optional ones mean "unknown". */
export interface DeviceSignals {
    /** Layout viewport width in CSS px. */
    viewportWidth: number;
    /** Layout viewport height in CSS px. */
    viewportHeight: number;
    /** `(pointer: coarse)` — the primary pointer is imprecise (touch). */
    coarsePointer?: boolean;
    /** `(any-pointer: fine)` — some attached pointer is precise (mouse, trackpad, stylus). */
    anyFinePointer?: boolean;
    /** `navigator.userAgentData.mobile` (Chromium only). */
    uaDataMobile?: boolean;
    /** `navigator.userAgent`, used only when the other signals are missing. */
    userAgent?: string;
}

/** Returns true when `value` is one of the accepted interface preferences. */
export function isUiModePreference(value: unknown): value is UiModePreference {
    return typeof value === 'string' && (UI_MODE_PREFERENCES as readonly string[]).includes(value);
}

/** Pure heuristic: which interface suits a device with these signals. */
export function detectUiMode(signals: DeviceSignals): UiMode {
    const { viewportWidth, viewportHeight } = signals;

    if (viewportWidth > 0 && viewportWidth <= MOBILE_MAX_VIEWPORT_WIDTH) {
        return 'mobile';
    }

    const shortSide = Math.min(viewportWidth, viewportHeight);
    const phoneSized = shortSide > 0 && shortSide <= PHONE_MAX_SHORT_SIDE;
    if (!phoneSized) {
        return 'desktop';
    }

    if (signals.uaDataMobile !== undefined) {
        return signals.uaDataMobile ? 'mobile' : 'desktop';
    }
    if (signals.coarsePointer !== undefined) {
        return signals.coarsePointer && !signals.anyFinePointer ? 'mobile' : 'desktop';
    }
    if (signals.userAgent && PHONE_USER_AGENT.test(signals.userAgent)) {
        return 'mobile';
    }
    return 'desktop';
}

/** Resolves a preference to the interface to render. */
export function resolveUiMode(preference: UiModePreference, detected: UiMode): UiMode {
    return preference === 'auto' ? detected : preference;
}

/** Minimal shape of `window` needed by `readDeviceSignals` (eases testing). */
export interface DeviceWindow {
    innerWidth: number;
    innerHeight: number;
    matchMedia?: (query: string) => { matches: boolean };
    navigator?: {
        userAgent?: string;
        userAgentData?: { mobile?: boolean };
    };
}

function mediaMatches(win: DeviceWindow, query: string): boolean | undefined {
    if (typeof win.matchMedia !== 'function') return undefined;
    try {
        return win.matchMedia(query).matches;
    } catch {
        return undefined;
    }
}

/** Collects detection signals from a browser window. */
export function readDeviceSignals(win: DeviceWindow = window): DeviceSignals {
    const nav = win.navigator;
    const uaDataMobile = nav?.userAgentData?.mobile;
    return {
        viewportWidth: win.innerWidth,
        viewportHeight: win.innerHeight,
        coarsePointer: mediaMatches(win, '(pointer: coarse)'),
        anyFinePointer: mediaMatches(win, '(any-pointer: fine)'),
        uaDataMobile: typeof uaDataMobile === 'boolean' ? uaDataMobile : undefined,
        userAgent: nav?.userAgent,
    };
}
