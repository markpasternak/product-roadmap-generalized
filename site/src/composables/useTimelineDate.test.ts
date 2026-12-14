import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { useTimelineDate } from './useTimelineDate';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('advances at local midnight and catches up on return without hidden timers', async () => {
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']});
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.setSystemTime(new Date(2026, 2, 28, 23, 59, 59));
  const w = mount(defineComponent({
    setup() {
      const day = useTimelineDate();
      return () => h('time', day.value);
    },
  }));
  expect(w.text()).toBe('2026-03-28');
  await vi.advanceTimersByTimeAsync(1000);
  expect(w.text()).toBe('2026-03-29');
  const scheduled = vi.getTimerCount();
  expect(scheduled).toBeGreaterThan(0);
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(vi.getTimerCount()).toBe(scheduled - 1);
  vi.setSystemTime(new Date(2026, 2, 30, 8));
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  await w.vm.$nextTick();
  expect(w.text()).toBe('2026-03-30');
  const resumed = vi.getTimerCount();
  expect(resumed).toBeGreaterThan(0);
  w.unmount();
  expect(vi.getTimerCount()).toBe(resumed - 1);
});
