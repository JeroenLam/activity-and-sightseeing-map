<template>
  <!-- Bottom tab bar for the mobile interface: the most used pages within thumb reach.
       Less frequent pages live in the header's menu (AppHeader). -->
  <nav class="mobile-tab-bar" :aria-label="t('nav.mainNavigation')">
    <router-link v-for="tab in TABS" :key="tab.to" :to="tab.to" class="tab" :class="{ active: isActive(tab.to) }">
      <svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="tab.icon" /></svg>
      <span class="tab-label">{{ t(tab.labelKey) }}</span>
    </router-link>
  </nav>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { NAV_ICONS } from './navIcons';

const { t } = useI18n();
const route = useRoute();

/** Tabs shown in the bar, in order. */
const TABS = [
  { to: '/', labelKey: 'nav.map', icon: NAV_ICONS.map },
  { to: '/add', labelKey: 'nav.add', icon: NAV_ICONS.add },
  { to: '/locations', labelKey: 'nav.manage', icon: NAV_ICONS.list },
  { to: '/stats', labelKey: 'nav.stats', icon: NAV_ICONS.stats },
  { to: '/profile', labelKey: 'nav.profile', icon: NAV_ICONS.profile },
] as const;

/** The map tab is active only on `/`, other tabs also on their sub-paths. */
function isActive(to: string): boolean {
  return to === '/' ? route.path === '/' : route.path.startsWith(to);
}
</script>

<style scoped>
.mobile-tab-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 900;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  height: calc(var(--bottom-nav-height) + env(safe-area-inset-bottom));
  padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background: var(--color-surface);
  border-top: 1px solid var(--color-border);
  box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.06);
}

.tab {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 44px;
  color: var(--color-text-secondary);
  text-decoration: none;
  font-size: 0.7rem;
  font-weight: 500;
  -webkit-tap-highlight-color: transparent;
}

.tab:hover {
  text-decoration: none;
}

.tab.active {
  color: var(--color-primary);
}

.tab-icon {
  width: 24px;
  height: 24px;
  fill: currentColor;
}

.tab-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 2px;
}
</style>
