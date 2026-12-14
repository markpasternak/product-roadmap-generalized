import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { flushPromises } from "@vue/test-utils";
import { shallowRef } from 'vue';
import { createPublishedContext, publishedContextKey, type PublishedContext } from '../../lib/published/usePublishedContent';
import type { PublishedContent } from '../../lib/published/model';
import type { PublishedRelease } from '../../lib/published/client';
import type { ItemVM } from "../../lib/filters";

// Board pulls in a lot of real child components (drawer, editors, share dialog); auto-stub
// them via `global.stubs: true` below so this test only exercises Board's own script:
// U4 edit-mode persistence/auto-resume, and U9's newer-version reload affordance
// (including the clear-vs-keep predicate in reloadToLatest).
const meMock = vi.fn(async () => ({ editor: true, login: "octocat" }));
const syncMock = vi.fn();
// U4 (R4/R5/KTD4): defaults to "unavailable" (null) so every test not explicitly exercising
// the deploy-status poll degrades silently — matching real behavior in local dev / when the
// endpoint 401s — rather than needing every existing doSync test to also mock it.
const deployStatusMock = vi.fn(
  async () =>
    null as null | {
      status: string;
      conclusion: string;
      headSha: string;
      htmlUrl: string;
    },
);
let newVersionCb: (() => void) | null = null;
const watchForNewVersionMock = vi.fn((cb: () => void, _intervalMs?: number) => {
  newVersionCb = cb;
  return vi.fn();
});

vi.mock("../../lib/edit/client", () => ({
  EDIT_API: "https://edit.example.test",
  authedRequest: vi.fn(
    async (path: string) =>
      new Response(
        JSON.stringify(
          path === "/api/assets" ? [] : { revision: 0, data: null },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  ),
  publicationStatus: vi.fn(async () => ({ ok: false })),
  clearToken: vi.fn(),
  rememberSignInLocation: vi.fn(),
  readTokenFromHash: vi.fn(() => null),
  me: (...args: unknown[]) => meMock(...(args as [])),
  loginUrl: vi.fn(() => "#"),
  fetchItems: vi.fn(async () => []),
  sync: (...args: unknown[]) => syncMock(...(args as [])),
  deployStatus: (...args: unknown[]) => deployStatusMock(...(args as [])),
  // RecentChanges (U2) resolves the activity feed through the same session
  // token the rest of the edit client uses — no token means no fetch (R14),
  // so the peek simply doesn't render in these tests.
  getToken: vi.fn(() => null),
}));
vi.mock("../../lib/share/canvasdrop", () => ({
  getCanvasdrop: vi.fn(() => null),
  updateAuthoredCanvas: vi.fn(),
}));
vi.mock("../../lib/edit/version", () => ({
  fetchDeployedCommit: vi.fn(async () => null),
  watchForNewVersion: (cb: () => void, intervalMs?: number) =>
    watchForNewVersionMock(cb, intervalMs),
}));

import Board from "./Board.vue";
import { useEditStore, KEY } from "../../lib/edit/store";
import { fetchDeployedCommit } from "../../lib/edit/version";

const item = (over: Partial<ItemVM> = {}): ItemVM => ({
  id: "TALK-1",
  title: "Existing item",
  product: "Podcasts & Audiobooks",
  horizon: "Now",
  stage: "Building",
  owner: "mark@example.com",
  impact: "High",
  effort: "Low",
  visibility: "Internal",
  order: 1,
  updated: "2026-07-01",
  tags: ["workflow"],
  themes: ["one-view"],
  oneliner: "An existing card",
  outcome: "The outcome",
  sections: [{ heading: "Why it matters", text: "because" }],
  editUrl: "https://github.com/edit/x",
  links: [],
  text: "haystack",
  href: "/item/TALK-1",
  ...over,
});

let wrappers: VueWrapper[] = [];
async function mountBoard(items: ItemVM[] = [item()], context?: PublishedContext) {
  const w = mount(Board, {
    attachTo: document.body,
    props: { items },
    global: {
      provide: context ? { [publishedContextKey as symbol]: context } : {},
      stubs: {
        transition: false,
        ResourceEditor: { template: "<div><slot /></div>" },
      },
    },
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear(); // board-state (horizonFocus/filters) persists here — isolate tests
  window.history.replaceState(null, "", "/"); // ?horizon=/?item= in the URL leaks between tests
  meMock.mockClear();
  meMock.mockResolvedValue({ editor: true, login: "octocat" });
  syncMock.mockReset();
  deployStatusMock.mockReset();
  deployStatusMock.mockResolvedValue(null);
  vi.mocked(fetchDeployedCommit).mockReset().mockResolvedValue(null);
  watchForNewVersionMock.mockClear();
  newVersionCb = null;
  vi.spyOn(window.location, "reload").mockImplementation(() => {});
});

describe('published revisions preserve the editor working base', () => {
  function publication(items = [item()]) {
    return createPublishedContext(shallowRef({
      release: { commit: 'a'.repeat(40) } as PublishedRelease,
      model: { items: [], boardItems: items, documents: [], documentHtml: {}, audience: 'internal' } as PublishedContent,
    }));
  }
  it('patches a viewer in place and preserves filters and selection by stable ID', async () => {
    meMock.mockResolvedValue({ editor: false, login: '' });
    const context = publication();
    const w = await mountBoard([item()], context);
    const vm = w.vm as any;
    vm.filters.q = 'Existing'; vm.selected = item();
    await flushPromises();
    expect(context.blocked.value).toBe(false);
    const changed = item({ title: 'Existing item, updated', horizon: 'Next' });
    await w.setProps({ items: [changed] });
    expect(vm.liveItems[0].horizon).toBe('Next');
    expect(vm.selected.title).toBe(changed.title);
    expect(vm.filters.q).toBe('Existing');
    expect(watchForNewVersionMock).not.toHaveBeenCalled();
    expect(window.location.reload).not.toHaveBeenCalled();
    await w.setProps({ items: [] });
    expect(w.get('[data-published-removal]').text()).toContain('no longer part');
    expect(vm.selected).toBeNull();
  });
  it('retains dirty fields and bodies, including a remotely deleted open item', async () => {
    const context = publication();
    const w = await mountBoard([item()], context);
    const store = useEditStore();
    store.setField('TALK-1', 'title', 'My draft'); store.setBody('TALK-1', 'My unpublished body');
    (w.vm as any).openEditor('TALK-1');
    await flushPromises();
    expect(context.blocked.value).toBe(true);
    const before = store.snapshot();
    await w.setProps({ items: [] });
    expect(store.snapshot()).toEqual(before);
    expect((w.vm as any).editingItem.title).toBe('My draft');
    expect((w.vm as any).liveItems[0].title).toBe('Existing item');
    expect(watchForNewVersionMock).not.toHaveBeenCalled();
  });
  it('protects an inline title before it has even entered the draft store', async () => {
    localStorage.setItem('rm-edit-mode', '1');
    const context = publication();
    const w = await mountBoard([item()], context);
    await w.get('[data-test="card-title"]').trigger('dblclick');
    const input = w.get('[data-test="rename-input"]');
    await input.setValue('Typing an inline title');
    expect(useEditStore().dirtyCount.value).toBe(0);
    expect(context.blocked.value).toBe(true);
    await w.setProps({ items: [item({ title: 'Remote title' })] });
    expect((input.element as HTMLInputElement).value).toBe('Typing an inline title');
    expect((w.vm as any).liveItems[0].title).toBe('Existing item');
  });
  it('keeps a saved-but-not-live receipt and its working view until existing live proof clears it', async () => {
    const context = publication();
    const w = await mountBoard([item()], context);
    useEditStore().recordCommit('b'.repeat(40), '{}');
    await flushPromises();
    expect(context.blocked.value).toBe(true);
    await w.setProps({ items: [item({ title: 'New published title' })] });
    expect((w.vm as any).liveItems[0].title).toBe('Existing item');
    expect(useEditStore().committedSha.value).toBe('b'.repeat(40));
    useEditStore().clearCommit();
    await flushPromises();
    expect((w.vm as any).liveItems[0].title).toBe('New published title');
  });
  it('defers a drag and applies only after it ends, without clearing a store operation', async () => {
    const context = publication();
    const w = await mountBoard([item()], context);
    const vm = w.vm as any;
    vm.draggingId = 'TALK-1'; await flushPromises();
    expect(context.blocked.value).toBe(true);
    await w.setProps({ items: [item({ title: 'Remote title' })] });
    expect(vm.liveItems[0].title).toBe('Existing item');
    vm.draggingId = null; await flushPromises();
    expect(vm.liveItems[0].title).toBe('Remote title');
    expect(useEditStore().dirtyCount.value).toBe(0);
  });
  it('loads a clean editor base from the accepted published commit, not moving main', async () => {
    const { fetchItems } = await import('../../lib/edit/client');
    const context = publication();
    const w = await mountBoard([item()], context);
    (w.vm as any).editMode = true; await flushPromises();
    vi.mocked(fetchItems).mockClear();
    context.current.value = { ...context.current.value, release: { ...context.current.value.release!, commit: 'c'.repeat(40) } };
    await w.setProps({ items: [item({ title: 'Published C' })] });
    await flushPromises();
    expect(fetchItems).toHaveBeenCalledWith('c'.repeat(40));
    expect(window.location.reload).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  for (const w of wrappers) w.unmount();
  wrappers = [];
  useEditStore().clear();
  useEditStore().clearCommit();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Object.defineProperty(document, 'hidden', {value: false, configurable: true});
});

describe("account drafts and recoverable publication", () => {
  const status = (w: VueWrapper) => w.get('[data-test="save-status"]');
  const send = (w: VueWrapper) => (w.vm as any).doSync();
  async function editing() {
    localStorage.setItem("rm-edit-mode", "1");
    return mountBoard();
  }
  it('moves cards by keyboard using the same draft path as dragging', async () => {
    const w = await editing();
    await (w.vm as any).moveCard(item(), 'right');
    expect(useEditStore().snapshot().fields['TALK-1'].horizon).toBe('Next');
    await (w.vm as any).moveCard(item(), 'up');
    expect(w.text()).toContain('To change priority, choose one product');
  });
  it("shows one save status in editing and inside the item editor", async () => {
    const w = await editing();
    expect(w.find('[data-test="save-status"]').exists()).toBe(false);
    useEditStore().setBody("TALK-1", "Unpublished text");
    await flushPromises();
    expect(status(w).text()).toContain("1 unpublished change");
    expect(w.find('[data-test="editing-banner"]').exists()).toBe(false);
    (w.vm as any).openEditor("TALK-1");
    await flushPromises();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('[data-test="save-status"]'),
      ).toHaveLength(1),
    );
  });
  it("leaves editing without a decision dialog and keeps the draft", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    (w.vm as any).toggleEditMode();
    await flushPromises();
    expect(w.find('[data-test="exit-edit-prompt"]').exists()).toBe(false);
    expect(w.find('[data-test="unpublished-indicator"]').exists()).toBe(true);
    expect(useEditStore().fieldValue("TALK-1", "title")).toBe("Mine");
  });
  it("does not warn when leaving with a durable local draft", async () => {
    await editing();
    useEditStore().setBody("TALK-1", "durable");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
  it("clears committed edits and keeps saving status visible", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    await flushPromises();
    expect(useEditStore().dirtyCount.value).toBe(0);
    expect(status(w).text()).toContain("Changes saved");
    expect(status(w).text()).not.toContain("Your changes are live");
  });
  it("keeps typing during publication as a new unpublished change", async () => {
    const w = await editing();
    const store = useEditStore();
    store.setBody("TALK-1", "first");
    let finish!: (r: any) => void;
    syncMock.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const work = send(w);
    await flushPromises();
    store.setBody("TALK-1", "second");
    finish({ ok: true, sha: "a".repeat(40) });
    await work;
    expect(store.bodyValue("TALK-1")).toBe("second");
    expect(store.dirtyCount.value).toBe(1);
  });
  it('refreshes the file library after a committed resource change', async () => {
    const { listResources, invalidateResourceLibrary } = await import('../../lib/edit/resourceClient');
    const { authedRequest } = await import('../../lib/edit/client');
    const w = await editing();
    invalidateResourceLibrary();
    vi.mocked(authedRequest).mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'ast_one', name: 'Before', revisions: [] }])));
    expect((await listResources())[0]!.name).toBe('Before');
    useEditStore().setAssets({ attach: [], update: [{ id: 'ast_one', baseManifestSha: 'b'.repeat(40), name: 'After' }] });
    syncMock.mockResolvedValueOnce({ ok: true, sha: 'a'.repeat(40) });
    await send(w);
    await flushPromises();
    vi.mocked(authedRequest).mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'ast_one', name: 'After', revisions: [] }])));
    expect((await listResources())[0]!.name).toBe('After');
    invalidateResourceLibrary();
  });
  it("retries the frozen payload and identity after a lost response", async () => {
    const w = await editing();
    useEditStore().setBody("TALK-1", "first");
    syncMock.mockRejectedValueOnce(new Error("lost response"));
    await send(w);
    const first = syncMock.mock.calls[0][0];
    useEditStore().setBody("TALK-1", "second");
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    expect(syncMock.mock.calls[1][0]).toEqual(first);
    expect(useEditStore().bodyValue("TALK-1")).toBe("second");
  });
  it("recovers a confirmed receipt without resending", async () => {
    const { publicationStatus } = await import("../../lib/edit/client");
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockRejectedValueOnce(new Error("lost"));
    vi.mocked(publicationStatus).mockResolvedValueOnce({
      ok: true,
      sha: "a".repeat(40),
    });
    await send(w);
    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(useEditStore().dirtyCount.value).toBe(0);
  });
  it("keeps the receipt pending until the committed tree can be read", async () => {
    const { fetchItems } = await import("../../lib/edit/client");
    const w = await editing();
    useEditStore().setBody("TALK-1", "first");
    vi.mocked(fetchItems).mockRejectedValueOnce(new Error("unavailable"));
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    expect(useEditStore().snapshot().requestPayload).not.toBeNull();
    expect(useEditStore().bodyValue("TALK-1")).toBe("first");
  });
  it("compares overlapping edits while retaining the draft", async () => {
    const w = await editing();
    useEditStore().setBody("TALK-1", "mine");
    syncMock.mockResolvedValueOnce({
      ok: false,
      conflict: ["TALK-1"],
      state: "conflict",
    });
    await send(w);
    await flushPromises();
    expect(w.text()).toContain("Review overlapping changes");
    expect(w.text()).toContain("Your draft");
    expect(w.text()).toContain("Latest published version");
    expect(useEditStore().bodyValue("TALK-1")).toBe("mine");
    expect(useEditStore().snapshot().requestPayload).toBeNull();
  });
  it("makes unavailable deployment checks actionable", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    await flushPromises();
    expect(status(w).text()).toContain("live update not confirmed");
    expect(status(w).text()).toContain("Check again");
  });
  it("requires deployed-version proof before reporting live", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    deployStatusMock.mockResolvedValueOnce({
      status: "completed",
      conclusion: "success",
      headSha: "a".repeat(40),
      htmlUrl: "",
    });
    await send(w);
    await flushPromises();
    expect(status(w).text()).not.toContain("Your changes are live");
    deployStatusMock.mockResolvedValueOnce({
      status: "completed",
      conclusion: "success",
      headSha: "b".repeat(40),
      htmlUrl: "",
      live: true,
      includesCommit: true,
    } as any);
    (w.vm as any).startDeployPoll("a".repeat(40));
    await flushPromises();
    expect(status(w).text()).toContain("Your changes are live");
    expect(useEditStore().committedSha.value).toBeNull();
  });
  it("retains old pending commits on reload for verification", async () => {
    useEditStore().recordCommit("a".repeat(40), "{}");
    const w = await editing();
    expect(deployStatusMock).toHaveBeenCalled();
    expect(status(w).text()).toContain("Changes saved");
  });
  it("does not build a no-op publication", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockResolvedValueOnce({ ok: true, noChanges: true, sha: "" });
    await send(w);
    expect(useEditStore().dirtyCount.value).toBe(0);
    expect(deployStatusMock).not.toHaveBeenCalled();
  });
  it("shows site updates without hiding actionable publication errors", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "owner", "");
    await send(w);
    newVersionCb?.();
    await flushPromises();
    expect(w.find('[data-test="reload-latest"]').exists()).toBe(true);
    expect(status(w).text()).toContain("owner");
  });
  it("confirms an exact live version even when build status is unavailable", async () => {
    const { fetchDeployedCommit } = await import("../../lib/edit/version");
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    vi.mocked(fetchDeployedCommit).mockResolvedValueOnce("a".repeat(40));
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    await flushPromises();
    expect(status(w).text()).toContain("Your changes are live");
    expect(useEditStore().committedSha.value).toBeNull();
  });
  it('confirms live within half a second without waiting for a stalled status request', async () => {
    const w = await editing();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    deployStatusMock.mockImplementationOnce(() => new Promise(() => {}));
    useEditStore().setField('TALK-1', 'title', 'Mine');
    syncMock.mockResolvedValueOnce({ok: true, sha: 'a'.repeat(40)});
    await send(w);
    await flushPromises();
    vi.mocked(fetchDeployedCommit).mockResolvedValue('a'.repeat(40));
    await vi.advanceTimersByTimeAsync(499);
    expect(status(w).text()).not.toContain('Your changes are live');
    await vi.advanceTimersByTimeAsync(1);
    expect(status(w).text()).toContain('Your changes are live');
    expect(deployStatusMock).toHaveBeenCalledTimes(1);
    const count = vi.mocked(fetchDeployedCommit).mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(count);
  });
  it('pauses publication requests in a hidden tab and backs off version failures', async () => {
    const w = await editing();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    useEditStore().setField('TALK-1', 'title', 'Mine');
    syncMock.mockResolvedValueOnce({ok: true, sha: 'a'.repeat(40)});
    await send(w);
    await flushPromises();
    vi.mocked(fetchDeployedCommit).mockClear();
    deployStatusMock.mockClear();
    Object.defineProperty(document, 'hidden', {value: true, configurable: true});
    await vi.advanceTimersByTimeAsync(32000);
    expect(fetchDeployedCommit).not.toHaveBeenCalled();
    expect(deployStatusMock).not.toHaveBeenCalled();
    Object.defineProperty(document, 'hidden', {value: false, configurable: true});
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(1);
    vi.mocked(fetchDeployedCommit).mockResolvedValue('a'.repeat(40));
    await vi.advanceTimersByTimeAsync(4000);
    expect(status(w).text()).toContain('Your changes are live');
  });
  it('bounds live checks during publication and backs off after the initial burst', async () => {
    const w = await editing();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    vi.mocked(fetchDeployedCommit).mockResolvedValue('c'.repeat(40));
    deployStatusMock.mockImplementationOnce(() => new Promise(() => {}));
    useEditStore().setField('TALK-1', 'title', 'Mine');
    syncMock.mockResolvedValueOnce({ok: true, sha: 'a'.repeat(40)});
    await send(w);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(20000);
    const count = vi.mocked(fetchDeployedCommit).mock.calls.length;
    expect(count).toBeLessThanOrEqual(29);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(count + 1);
  });
  it('ignores a late live response after a newer publication starts', async () => {
    const w = await editing();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    useEditStore().setField('TALK-1', 'title', 'Mine');
    syncMock.mockResolvedValueOnce({ok: true, sha: 'a'.repeat(40)});
    await send(w);
    await flushPromises();
    let resolveOld!: (value: string) => void;
    vi.mocked(fetchDeployedCommit).mockImplementationOnce(() => new Promise(resolve => {resolveOld = resolve;}));
    await vi.advanceTimersByTimeAsync(4000);
    useEditStore().setField('TALK-1', 'title', 'Newer');
    syncMock.mockResolvedValueOnce({ok: true, sha: 'b'.repeat(40)});
    await send(w);
    await flushPromises();
    resolveOld('a'.repeat(40));
    await flushPromises();
    expect(status(w).text()).not.toContain('Your changes are live');
    expect(useEditStore().committedSha.value).toBe('b'.repeat(40));
    w.unmount();
    const count = vi.mocked(fetchDeployedCommit).mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchDeployedCommit).toHaveBeenCalledTimes(count);
  });
  it("keeps a dismissed receipt hidden when changing editor surfaces", async () => {
    const w = await editing();
    useEditStore().setField("TALK-1", "title", "Mine");
    syncMock.mockResolvedValueOnce({ ok: true, sha: "a".repeat(40) });
    await send(w);
    await flushPromises();
    await w.get('[aria-label="Dismiss publication status"]').trigger('click');
    expect((w.vm as any).visiblePublication).toBeNull();
    expect(useEditStore().committedSha.value).toBe("a".repeat(40));
    useEditStore().setField("TALK-1", "title", "Next edit");
    await flushPromises();
    expect(status(w).text()).toContain("1 unpublished change");
    expect(status(w).text()).not.toContain("Changes saved");
  });

});

it('does not submit a draft when GitHub is signed out', async () => {
  meMock.mockResolvedValueOnce({ editor: false, login: '' });
  const w = await mountBoard();
  await (w.vm as any).doSync();
  expect(syncMock).not.toHaveBeenCalled();
});
it('retains an editable draft after GitHub rejects publishing permission', async () => {
  localStorage.setItem('rm-edit-mode', '1');
  const w = await mountBoard();
  useEditStore().setBody('TALK-1', 'Keep this');
  syncMock.mockResolvedValueOnce({ ok: false, state: 'invalid', errors: ['Editing access removed'] });
  await (w.vm as any).doSync();
  expect(useEditStore().snapshot().requestPayload).toBeNull();
  expect(useEditStore().bodyValue('TALK-1')).toBe('Keep this');
});
