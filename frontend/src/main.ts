import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';
import { i18n } from './i18n';
import { cleanupLegacyOfflineMode } from './lib/legacyOfflineCleanup';
import { useUiModeStore } from './stores/uiMode';
import './assets/main.css';

// Some mobile browsers can emit click targets that are Nodes without Element.closest.
// Provide a defensive fallback so delegated handlers do not crash.
if (!(Node.prototype as any).closest) {
    (Node.prototype as any).closest = function (selector: string) {
        const element = this instanceof Element ? this : this.parentElement;
        return element?.closest(selector) ?? null;
    };
}

const app = createApp(App);

app.use(createPinia());
// Decide mobile vs desktop interface (sets <html data-ui>) before the first render.
useUiModeStore();
app.use(router);
app.use(i18n);

// The app no longer works offline: remove the service worker and cached
// data that older versions left behind so they cannot serve stale content.
void cleanupLegacyOfflineMode();

app.mount('#app');
