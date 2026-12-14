import { expect, it, vi } from 'vitest';
import type { Canvasdrop, Me } from './canvasdrop';
import { currentViewer } from './identity';

it('shares only pending requests to the same SDK and forgets failures and roles', async () => {
  const me = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'one' } as Me);
  const session = { me } as unknown as Canvasdrop;
  const first = currentViewer(session);
  expect(currentViewer(session)).toBe(first);
  await expect(first).rejects.toThrow('offline');
  const next = currentViewer(session);
  expect(next).toBe(currentViewer(session));
  expect(currentViewer({ me } as unknown as Canvasdrop)).not.toBe(next);
  await next;
  expect(currentViewer(session)).not.toBe(next);
  expect(me).toHaveBeenCalledTimes(4);
});
