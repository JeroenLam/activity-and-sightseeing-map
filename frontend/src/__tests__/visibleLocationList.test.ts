import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import VisibleLocationList from '@/components/map/VisibleLocationList.vue';
import type { LocationFeature } from '@/types';

/**
 * The sidebar list of visible locations only renders the rows in (and
 * near) its scroll viewport, so its cost no longer grows with the number of
 * locations on the map.
 */

function features(count: number): LocationFeature[] {
    return Array.from({ length: count }, (_, i) => ({
        type: 'Feature',
        id: `id-${i}`,
        geometry: { type: 'Point', coordinates: [5, 52] },
        properties: {
            name: `Place ${i}`,
            type: { id: 't', name: 'T', color: '#123456', icon: '' },
        },
    }) as LocationFeature);
}

// Without layout the list uses a 600px viewport: 600 / 26 → 24 rows, plus overscan 8.
const mountList = (count: number) => mount(VisibleLocationList, { props: { features: features(count) } });
const rowNames = (wrapper: ReturnType<typeof mountList>) => wrapper.findAll('li').map((li) => li.text());

describe('VisibleLocationList', () => {
    it('renders every row of a short list', () => {
        const wrapper = mountList(5);
        expect(rowNames(wrapper)).toEqual(['Place 0', 'Place 1', 'Place 2', 'Place 3', 'Place 4']);
    });

    it('renders only the rows near the viewport of a long list', () => {
        const wrapper = mountList(1000);
        expect(wrapper.findAll('li')).toHaveLength(32);
        expect(rowNames(wrapper)[0]).toBe('Place 0');
        // The spacer still makes the scrollbar as tall as the full list.
        expect(wrapper.find('.visible-list-spacer').attributes('style')).toContain('height: 26000px');
    });

    it('renders the rows at the new position after scrolling', async () => {
        const wrapper = mountList(1000);
        const scroller = wrapper.find('.visible-list').element as HTMLElement;
        scroller.scrollTop = 26 * 500;
        await wrapper.find('.visible-list').trigger('scroll');
        await nextTick();

        const names = rowNames(wrapper);
        expect(names).toContain('Place 500');
        expect(names).not.toContain('Place 0');
        expect(names[0]).toBe('Place 492'); // overscan above the first visible row
        expect(wrapper.find('.visible-list-rows').attributes('style')).toContain('translateY(12792px)');
    });

    it('shows the full name as a tooltip and the type color', () => {
        const wrapper = mountList(1);
        const row = wrapper.find('li');
        expect(row.attributes('title')).toBe('Place 0');
        expect(row.find('.vis-dot').attributes('style')).toContain('background: #123456');
    });

    it('emits select with the clicked feature', async () => {
        const wrapper = mountList(3);
        await wrapper.findAll('li')[1].trigger('click');
        expect(wrapper.emitted('select')?.[0]?.[0]).toMatchObject({ id: 'id-1' });
    });
});
