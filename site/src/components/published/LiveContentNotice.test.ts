import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import LiveContentNotice from './LiveContentNotice.vue';
import { createPublishedContext, publishedContextKey } from '../../lib/published/usePublishedContent';
import type { PublishedView } from '../../lib/published/client';

it('retries through the existing watcher and never reloads over an active draft', async () => {
  const refresh = vi.fn();
  const context = createPublishedContext(shallowRef({} as PublishedView), refresh);
  context.status.value = 'error';
  context.guard(() => true);
  const w = mount(LiveContentNotice, {global:{provide:{[publishedContextKey]:context}}});
  await w.get('button').trigger('click');
  expect(refresh).toHaveBeenCalledOnce();
  context.status.value = 'application';
  await w.vm.$nextTick();
  expect(w.find('button').exists()).toBe(false);
  expect(w.text()).toContain('before reloading');
  w.unmount();
});
