/**
 * One-off cleanup of what the removed offline/sync mode left in the browser.
 *
 * Earlier versions of the app registered a caching service worker (`/sw.js`)
 * and kept copies of the user's data plus a queue of unsent changes in
 * `localStorage` under the `activiteiten-offline-v1:` prefix. The app now
 * assumes it is always online and talks to the API directly, so those
 * leftovers are only stale data: this module removes them on startup.
 *
 * Everything here is best effort and never throws, so a browser without
 * service worker support or with storage disabled still starts normally.
 */

/** Prefix of every `localStorage` key written by the old offline store. */
export const LEGACY_OFFLINE_STORAGE_PREFIX = 'activiteiten-offline-v1:';

/** Prefix of the Cache Storage buckets created by the old service worker. */
export const LEGACY_CACHE_PREFIX = 'activiteiten-web-cache';

/** Remove the cached data, sync queue and sync cursor of the old offline mode. */
export function clearLegacyOfflineStorage(storage: Storage = window.localStorage): void {
    try {
        const keys: string[] = [];
        for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (key?.startsWith(LEGACY_OFFLINE_STORAGE_PREFIX)) keys.push(key);
        }
        keys.forEach((key) => storage.removeItem(key));
    } catch {
        // Storage can be unavailable (e.g. blocked cookies); nothing to clean then.
    }
}

/**
 * Unregister the old offline service worker and delete its caches, so the
 * browser stops serving cached app shells and API responses.
 */
export async function unregisterLegacyServiceWorker(): Promise<void> {
    try {
        if ('serviceWorker' in navigator) {
            const registrations = await navigator.serviceWorker.getRegistrations();
            await Promise.all(registrations.map((registration) => registration.unregister()));
        }
        if ('caches' in window) {
            const names = await caches.keys();
            await Promise.all(
                names.filter((name) => name.startsWith(LEGACY_CACHE_PREFIX)).map((name) => caches.delete(name)),
            );
        }
    } catch {
        // Best effort: failing to clean up must never block the app.
    }
}

/** Run every legacy offline cleanup step. */
export async function cleanupLegacyOfflineMode(): Promise<void> {
    clearLegacyOfflineStorage();
    await unregisterLegacyServiceWorker();
}
