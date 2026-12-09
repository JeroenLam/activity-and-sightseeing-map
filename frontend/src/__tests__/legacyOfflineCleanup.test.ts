import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    clearLegacyOfflineStorage,
    unregisterLegacyServiceWorker,
} from '@/lib/legacyOfflineCleanup';

/**
 * The removed offline mode left a service worker, Cache Storage buckets and
 * `localStorage` data behind in existing browsers; startup cleans them up
 * while leaving unrelated preferences (theme, icon cache, ...) alone.
 */
describe('legacy offline cleanup', () => {
    afterEach(() => {
        localStorage.clear();
        vi.unstubAllGlobals();
        Reflect.deleteProperty(navigator, 'serviceWorker');
    });

    it('removes only the old offline storage keys', () => {
        localStorage.setItem('activiteiten-offline-v1:queue', '[]');
        localStorage.setItem('activiteiten-offline-v1:locations', '{}');
        localStorage.setItem('theme', 'dark');

        clearLegacyOfflineStorage();

        expect(localStorage.getItem('activiteiten-offline-v1:queue')).toBeNull();
        expect(localStorage.getItem('activiteiten-offline-v1:locations')).toBeNull();
        expect(localStorage.getItem('theme')).toBe('dark');
    });

    it('unregisters service workers and deletes the old caches', async () => {
        const unregister = vi.fn().mockResolvedValue(true);
        Object.defineProperty(navigator, 'serviceWorker', {
            configurable: true,
            value: { getRegistrations: vi.fn().mockResolvedValue([{ unregister }]) },
        });
        const deleteCache = vi.fn().mockResolvedValue(true);
        vi.stubGlobal('caches', {
            keys: vi.fn().mockResolvedValue(['activiteiten-web-cache-v2', 'other-cache']),
            delete: deleteCache,
        });

        await unregisterLegacyServiceWorker();

        expect(unregister).toHaveBeenCalledTimes(1);
        expect(deleteCache).toHaveBeenCalledTimes(1);
        expect(deleteCache).toHaveBeenCalledWith('activiteiten-web-cache-v2');
    });

    it('never throws when the browser APIs fail', async () => {
        Object.defineProperty(navigator, 'serviceWorker', {
            configurable: true,
            value: { getRegistrations: vi.fn().mockRejectedValue(new Error('denied')) },
        });

        await expect(unregisterLegacyServiceWorker()).resolves.toBeUndefined();
    });
});
