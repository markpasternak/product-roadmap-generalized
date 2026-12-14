import type { Canvasdrop, Me } from './canvasdrop';

// Presence, navigation and the board mount together. Share only their
// outstanding request, never a resolved role, identity or failed check.
const pending = new WeakMap<Canvasdrop, Promise<Me>>();
export function currentViewer(sdk: Canvasdrop): Promise<Me> {
  const request = pending.get(sdk);
  if (request) return request;
  const next = sdk.me();
  pending.set(sdk, next);
  const clear = () => pending.delete(sdk);
  void next.then(clear, clear);
  return next;
}
