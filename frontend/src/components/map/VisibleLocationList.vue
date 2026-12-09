<template>
  <div ref="scrollEl" class="visible-list" @scroll.passive="onScroll">
    <!-- Full-height spacer keeps the scrollbar sized for every location. -->
    <div class="visible-list-spacer" :style="{ height: `${features.length * rowHeight}px` }">
      <ul class="visible-list-rows" :style="{ transform: `translateY(${range.start * rowHeight}px)` }">
        <li
          v-for="f in renderedFeatures"
          :key="f.id ?? f.properties.name"
          :style="{ height: `${rowHeight}px` }"
          :title="f.properties.name"
          @click="emit('select', f)"
        >
          <span class="vis-dot" :style="{ background: f.properties.type?.color || '#9E9E9E' }"></span>
          <span class="vis-name">{{ f.properties.name }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Scrollable list of the locations visible on the map.
 *
 * Only the rows inside the scroll viewport (plus a small overscan) are
 * rendered, positioned inside a spacer as tall as the whole list. With a
 * few hundred locations in view, rendering every row made the sidebar as
 * expensive to lay out as all the map markers together, and it re-rendered
 * on every pan and zoom. Rows have a fixed height so the visible slice can
 * be computed from the scroll position alone.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { LocationFeature } from '@/types';

const props = withDefaults(defineProps<{
  /** Locations to list, already in display order. */
  features: LocationFeature[];
  /** Height of one row in pixels; must match the row's rendered height. */
  rowHeight?: number;
  /** Extra rows rendered above and below the viewport for smooth scrolling. */
  overscan?: number;
}>(), {
  rowHeight: 26,
  overscan: 8,
});

const emit = defineEmits<{ select: [feature: LocationFeature] }>();

/** Viewport height used until the element has been measured (e.g. in tests). */
const FALLBACK_VIEWPORT_HEIGHT = 600;

const scrollEl = ref<HTMLElement>();
const scrollTop = ref(0);
const viewportHeight = ref(FALLBACK_VIEWPORT_HEIGHT);
let resizeObserver: ResizeObserver | null = null;

function measure() {
  const height = scrollEl.value?.clientHeight;
  viewportHeight.value = height || FALLBACK_VIEWPORT_HEIGHT;
}

function onScroll() {
  scrollTop.value = scrollEl.value?.scrollTop ?? 0;
}

/** Index range `[start, end)` of the rows to render. */
const range = computed(() => {
  const total = props.features.length;
  const first = Math.floor(scrollTop.value / props.rowHeight);
  const visibleCount = Math.ceil(viewportHeight.value / props.rowHeight);
  const start = Math.max(0, Math.min(first, total) - props.overscan);
  const end = Math.min(total, first + visibleCount + props.overscan);
  return { start, end };
});

const renderedFeatures = computed(() => props.features.slice(range.value.start, range.value.end));

// When the list shrinks below the scroll position (e.g. after zooming in),
// the browser clamps scrollTop; pick that up so the right rows render.
watch(() => props.features.length, () => {
  if (scrollEl.value) scrollTop.value = scrollEl.value.scrollTop;
});

onMounted(() => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && scrollEl.value) {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(scrollEl.value);
  }
});

onUnmounted(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<style scoped>
.visible-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}

.visible-list-spacer {
  position: relative;
}

.visible-list-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  will-change: transform;
}

.visible-list-rows li {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0 0.4rem;
  box-sizing: border-box;
  font-size: 0.8rem;
  cursor: pointer;
  border-radius: 4px;
}

.visible-list-rows li:hover {
  background: var(--color-bg);
}

/* Mobile interface: rows are touch-sized (MapView passes a 44px rowHeight). */
[data-ui="mobile"] .visible-list-rows li {
  font-size: 0.95rem;
  gap: 0.6rem;
}

.vis-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  min-width: 0;
}

.vis-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
</style>
