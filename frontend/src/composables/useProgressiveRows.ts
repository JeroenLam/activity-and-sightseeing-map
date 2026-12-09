import { computed, nextTick, onMounted, onUnmounted, ref, watch, type Ref, type WatchSource } from 'vue';

/**
 * Render a long table only as far as the user has scrolled.
 *
 * The locations table rendered every location as a row up front. With a
 * thousand locations that is ~10,000 DOM nodes, and because an auto-layout
 * table is laid out as a whole, opening the page, sorting and every search
 * keystroke cost one long layout of all of them.
 *
 * This composable keeps the table a plain table (same columns, same
 * widths, same text for find-in-page once scrolled to) but renders only the
 * rows from the top down to a little below the viewport. A spacer row
 * after them stands in for the rest, sized from the measured average row
 * height, so the scrollbar and the page height stay what they would be
 * with every row rendered. Scrolling (or a jump via the scrollbar) towards
 * the spacer renders the rows that are about to come into view.
 *
 * Unlike a full virtual list, rendered rows are never removed again while
 * the list stays the same. That keeps column widths from jumping while
 * scrolling (they can only grow as wider rows appear, as they did when
 * all rows were present), and rows need not have a fixed height. The
 * window is reset to its initial size only when `resetOn` changes (a new
 * search or sort order), not when the items are merely updated, e.g.
 * after editing a location, so the view does not jump.
 *
 * It listens to scroll events in the capture phase on the document, so it
 * works whichever element (the window or a container) scrolls the table.
 */
export interface ProgressiveRowsOptions {
    /** Rows rendered at first; enough to fill a tall screen. */
    initial?: number;
    /** Extra pixels below the viewport to render ahead. */
    overscanPx?: number;
    /** Row height assumed until rows have been measured. */
    estimatedRowHeight?: number;
    /** Watch sources whose change starts again from `initial` rows. */
    resetOn?: WatchSource[];
}

export function useProgressiveRows<T>(items: Ref<readonly T[]>, options: ProgressiveRowsOptions = {}) {
    const initial = options.initial ?? 60;
    const overscanPx = options.overscanPx ?? 600;

    /** The spacer element after the rendered rows (bind with `ref="..."`). */
    const spacer = ref<HTMLElement | null>(null);
    const count = ref(initial);
    const rowHeight = ref(options.estimatedRowHeight ?? 40);

    const renderedItems = computed(() =>
        count.value >= items.value.length ? items.value : items.value.slice(0, count.value),
    );
    const remaining = computed(() => Math.max(0, items.value.length - count.value));
    /** Height (px) of the spacer standing in for the rows not rendered yet. */
    const spacerHeight = computed(() => remaining.value * rowHeight.value);

    let frame: number | null = null;

    /** Render more rows if the spacer is within (or above) the overscanned viewport. */
    function update() {
        frame = null;
        const el = spacer.value;
        if (!el || remaining.value === 0) return;
        const top = el.getBoundingClientRect().top;

        // Measure the average height of the rendered rows (the spacer's
        // offset from the first row) so the spacer matches the real rows.
        const first = el.parentElement?.firstElementChild;
        if (first && first !== el && count.value > 0) {
            const measured = (top - first.getBoundingClientRect().top) / Math.min(count.value, items.value.length);
            if (measured > 1) rowHeight.value = measured;
        }

        const missingPx = window.innerHeight + overscanPx - top;
        if (missingPx <= 0) return;
        const more = Math.max(20, Math.ceil(missingPx / rowHeight.value));
        count.value = Math.min(items.value.length, count.value + more);
        // Check again once the new rows are in the DOM (they may be shorter than estimated).
        void nextTick(schedule);
    }

    function schedule() {
        if (frame === null) frame = requestAnimationFrame(update);
    }

    if (options.resetOn?.length) {
        watch(options.resetOn, () => {
            count.value = initial;
            void nextTick(schedule);
        });
    }
    // More items (e.g. after loading) may need more rows to fill the screen,
    // and the spacer only exists once the table is shown.
    watch([() => items.value.length, spacer], () => void nextTick(schedule));

    onMounted(() => {
        document.addEventListener('scroll', schedule, { capture: true, passive: true });
        window.addEventListener('resize', schedule, { passive: true });
        schedule();
    });

    onUnmounted(() => {
        document.removeEventListener('scroll', schedule, { capture: true });
        window.removeEventListener('resize', schedule);
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    });

    return { spacer, renderedItems, spacerHeight, renderedCount: count };
}
