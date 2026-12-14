<script setup lang="ts">
import PlannedDates from './PlannedDates.vue';
import ItemLabels from './ItemLabels.vue';
import { namedOwner } from '../../lib/cardMetadata';
import { computed, nextTick, ref } from 'vue';
import HighlightedText from '../ui/HighlightedText.vue';
import {
  PhArrowUpRight,
  PhArrowCounterClockwise,
  PhCopy,
  PhDotsSixVertical,
} from '@phosphor-icons/vue';
import {
  horizonDot,
  productColor,
  productShort,
} from '../../lib/display';
import { useEditStore } from '../../lib/edit/store';
import { guardPublishedContent } from '../../lib/published/usePublishedContent';
import { resourcePreviewURLs } from '../../lib/edit/resourceClient';
import type { ItemVM } from '../../lib/filters';
import { repositoryAssetPath, resourceHref } from '../../lib/resources';
import { coverPresentationStyle } from '../../lib/coverPresentation';

const props = withDefaults(defineProps<{
  item: ItemVM;
  /** Product identity is only needed when cards from multiple products share a horizon lane. */
  showProduct?: boolean;
  showHorizon?: boolean;
  active?: boolean;
  /** Client-facing (presentation) mode: no internal sizing, no plain tags, no owner. */
  client?: boolean;
  /** Drag-reorder affordance only (gated upstream on canEdit && editMode — SortableJS itself,
   * driven from Board, further gates whether a drag actually reorders/moves anything via its
   * `sort`/`group` options). Controls whether the drag handle renders — it does NOT gate the
   * dirty marker or discard affordance; see `editing`. */
  draggable?: boolean;
  /** In-app editing mode (gated upstream on canEdit && editMode): enables the dirty marker
   * and per-item discard affordance, independent of whether drag-reorder is also active. */
  editing?: boolean;
  /** Working-copy status from projectBoard(): highlights edited/new cards with a brand
   * accent, dims+strikes deleted ones. Undefined outside edit mode. */
  pending?: 'edited' | 'new' | 'deleted';
  /** Active board search query; rendered as quiet highlights on matching text outside presentation mode. */
  highlightQuery?: string;
  highlightWords?: string[];
  /** View preference. The selected cover itself is item content. */
  showCover?: boolean;
  /** Internal-only personal preference; presentation cards never show taxonomy. */
  showLabels?: boolean;
  /** Non-interactive use of the exact board-card composition, such as the item editor preview. */
  preview?: boolean;
}>(), { showCover: true });
const emit = defineEmits<{
  (e: 'select', item: ItemVM): void;
  (e: 'filter', token: string): void;
  (e: 'discard', id: string): void;
  (e: 'rename', payload: { id: string; title: string }): void;
  (e: 'duplicate', id: string): void;
  (e: 'move', direction: 'up' | 'down' | 'left' | 'right'): void;
}>();

// Edit mode only: the local changeset store is a singleton, so reading it here (rather
// than threading `dirty`/`isDirty` down as a prop from Board) keeps the wiring local to
// the card that needs it.
const editStore = useEditStore();
const dirty = computed(() => !!props.editing && editStore.isDirty(props.item.id));
const owner = computed(() => props.client ? '' : namedOwner(props.item.owner));

// SortableJS (driven from Board.vue) owns drag-and-drop entirely — it's configured with
// `handle: '.roadmap-drag-handle'`, so a drag can only ever start from the grip below, never
// from a click/tap anywhere else on the card. The handle is rendered as a sibling of the
// card surface (see the template — both live in the outer wrapper div, same as the
// discard/duplicate buttons below), so it never nests in the opening button,
// and a tap on it never bubbles into the surface's `@click` (open editor) since
// siblings don't bubble through each other — no stopPropagation needed for that.
function onDiscardClick(e: MouseEvent) {
  e.stopPropagation();
  emit('discard', props.item.id);
}
function onDuplicateClick(e: MouseEvent) {
  e.stopPropagation();
  emit('duplicate', props.item.id);
}

// Fix #2: inline rename via double-clicking the title (edit mode only). A real
// double-click still fires two `click` events (bubbling toward the card's own button,
// which opens the full editor) before the browser's `dblclick` ever fires — so the title's
// own click handler defers the `select` emit behind a short timer, and the second click of
// the pair cancels it (the upcoming `dblclick` takes over from there) instead of letting
// both clicks reach the editor. Only wired up while `editing`; outside edit mode the title
// has no listeners and clicks bubble to the card exactly as before.
const renaming = ref(false);
guardPublishedContent(renaming);
const renameValue = ref('');
const renameInput = ref<HTMLInputElement | null>(null);
let clickTimer: ReturnType<typeof setTimeout> | null = null;
const DBLCLICK_WINDOW_MS = 220;

function onTitleClick(e: MouseEvent) {
  if (!props.editing) return; // let it bubble to the card's own click handler, unchanged
  e.stopPropagation();
  if (clickTimer) {
    // Second click of a double-click: the imminent `dblclick` event owns this gesture.
    clearTimeout(clickTimer);
    clickTimer = null;
    return;
  }
  clickTimer = setTimeout(() => {
    clickTimer = null;
    emit('select', props.item);
  }, DBLCLICK_WINDOW_MS);
}
function onTitleDblClick(e: MouseEvent) {
  if (clickTimer) {
    clearTimeout(clickTimer);
    clickTimer = null;
  }
  if (!props.editing) return;
  e.preventDefault();
  e.stopPropagation();
  renameValue.value = props.item.title;
  renaming.value = true;
  void nextTick(() => {
    renameInput.value?.focus();
    renameInput.value?.select();
  });
}
function commitRename() {
  if (!renaming.value) return;
  const title = renameValue.value.trim();
  renaming.value = false;
  if (!title) return; // empty -> revert to prior title, no emit
  emit('rename', { id: props.item.id, title });
}
function cancelRename() {
  renaming.value = false;
}
function onRenameKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault();
    commitRename();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    cancelRename();
  }
}

const highlightWords = computed(() => (highlightQuery.value ? props.highlightWords : undefined));
const highlightQuery = computed(() => (props.client ? '' : (props.highlightQuery ?? '').trim()));
const coverSrc = computed(() => {
  if (!props.showCover || !props.item.cover) return '';
  const repoPath = repositoryAssetPath(props.item.cover);
  return (repoPath && resourcePreviewURLs.value[repoPath]) || resourceHref(props.item.cover, import.meta.env.BASE_URL);
});
const coverStyle = computed(() => coverPresentationStyle(props.item.coverPosition, props.item.coverFraming));

function openItem() {
  const select = () => emit('select', props.item);
  if (typeof document === 'undefined' || !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    select();
    return;
  }
  document.startViewTransition(async () => {
    select();
    await nextTick();
  });
}

function onSurfaceClick(event: MouseEvent) {
  if (!props.preview && !(event.target as Element).closest('button, a, input, [role="button"]')) openItem();
}

// R4: working-copy status from projectBoard() — a subtle brand-accent treatment for
// edited/new cards (ring + left accent bar, matching the existing `.roadmap-card-active`
// language), and a dimmed/struck-through treatment for cards flagged for deletion.
const pendingClass = computed(() => {
  if (props.pending === 'edited' || props.pending === 'new') return 'roadmap-card-pending';
  if (props.pending === 'deleted') return 'roadmap-card-deleted';
  return '';
});

// R2: a struck (pending-delete) card's discard control reverts the same as any other
// discard, but "Discard changes" reads wrong for a card that's already gone — it
// should read as undoing the deletion, i.e. Restore.
const isRestore = computed(() => props.pending === 'deleted');
const discardLabel = computed(() => (isRestore.value ? `Restore ${props.item.title}` : `Discard changes to ${props.item.title}`));
const discardTitle = computed(() => (isRestore.value ? 'Restore' : 'Discard changes'));
</script>

<template>
  <div class="relative roadmap-card-item" :data-item-id="item.id">
  <div
    class="group roadmap-card roadmap-product-card roadmap-action relative block w-full overflow-hidden rounded-2xl p-3.5 text-left transition duration-150"
    :class="[
      { 'roadmap-card-active': active },
      { 'roadmap-card-with-cover': !!coverSrc, 'roadmap-card-preview': preview },
      pendingClass,
    ]"
    :style="{ '--roadmap-product-accent': productColor[item.product as keyof typeof productColor] ?? 'var(--color-icons-subtle-default)' }"
    :data-horizon="item.horizon"
    @click="onSurfaceClick"
  >
    <button type="button" class="roadmap-card-open" :aria-label="item.title"
      :tabindex="preview ? -1 : 0" :aria-hidden="preview || undefined"
      @click.stop="!preview && openItem()" />
    <span
      v-if="dirty"
      data-test="dirty-dot"
      title="Unpublished changes"
      aria-label="Unpublished changes"
      class="absolute top-3 left-3 z-10 size-2 rounded-full bg-[color:var(--color-accent-brand-default)]"
    />
    <PhArrowUpRight
      v-if="!draggable && !preview"
      :size="14"
      class="card-open-arrow text-icons-subtle-default absolute top-3 right-3 z-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
      aria-hidden="true"
    />
    <span v-if="coverSrc" class="roadmap-card-cover roadmap-cover-media" :style="coverStyle" aria-hidden="true">
      <img class="roadmap-cover-backdrop" :src="coverSrc" alt="" loading="lazy" decoding="async" />
      <img class="roadmap-cover-fill" :src="coverSrc" alt="" loading="lazy" decoding="async" />
      <img class="roadmap-cover-reveal" :src="coverSrc" alt="" loading="lazy" decoding="async" />
      <span class="roadmap-card-cover-treatment" />
    </span>

    <div class="roadmap-card-content" :class="{ 'roadmap-card-content-over-cover': !!coverSrc }">
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1">
        <h3
          v-if="!renaming"
          data-test="card-title"
          :data-title-tooltip="item.title"
          class="text-[15px] font-semibold leading-snug text-text-primary-default pr-8"
          :class="pending === 'deleted' ? 'line-through opacity-70' : ''"
          @click="onTitleClick"
          @dblclick="onTitleDblClick"
        >
          <HighlightedText :text="item.title" :query="highlightQuery" :words="highlightWords" />
          <span
            v-if="pending === 'new'"
            data-test="pending-new-label"
            class="text-single-sm-medium ml-1.5 rounded-md px-1.5 py-0.5 align-middle font-semibold"
            :style="{ background: 'color-mix(in srgb, var(--color-accent-brand-default) 14%, transparent)', color: 'var(--color-accent-brand-default)' }"
          >
            new
          </span>
        </h3>
        <input
          v-else
          ref="renameInput"
          v-model="renameValue"
          type="text"
          data-test="rename-input"
          :aria-label="`Rename ${item.title}`"
          class="text-[15px] font-semibold leading-snug text-text-primary-default w-full rounded-md border border-border-subtle-default bg-card px-1.5 py-0.5 pr-4 outline-none focus:border-[color:var(--color-accent-brand-default)]"
          @click.stop
          @mousedown.stop
          @dragstart.stop
          @keydown="onRenameKeydown"
          @blur="commitRename"
        />
        <p v-if="item.oneliner" class="roadmap-card-oneliner text-body-sm text-text-subtle-default mt-1.5 line-clamp-2">
          <HighlightedText :text="item.oneliner" :query="highlightQuery" :words="highlightWords" />
        </p>
      </div>
    </div>

    <ItemLabels v-if="showLabels && !client" class="mt-2" :item="item" :preview="preview" @filter="emit('filter', $event)" />
    <div class="card-meta mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5" :class="editing ? 'pr-16' : ''">
      <span v-if="showProduct" class="card-product-badge" :title="item.product" role="img" :aria-label="item.product">
        <span aria-hidden="true">{{ productShort[item.product as keyof typeof productShort] ?? '?' }}</span>
      </span>
      <span
        v-if="showHorizon"
        class="roadmap-quiet-chip text-single-sm-medium text-text-primary-default inline-flex items-center gap-1.5 rounded-lg px-2 py-1"
      >
        <span class="h-3.5 w-1 rounded-full" :style="{ background: horizonDot[item.horizon as keyof typeof horizonDot] }" />
        {{ item.horizon }}
      </span>
      <span class="roadmap-quiet-chip text-single-sm-medium text-text-subtle-default inline-flex items-center gap-1 rounded-lg px-2 py-1">
        {{ item.stage }}
      </span>
      <span v-if="owner" class="text-single-sm-medium text-text-subtle-default" data-test="card-owner">
        {{ owner }}
      </span>
    </div>
    <PlannedDates :start-date="item.startDate" :end-date="item.endDate" compact />
    </div>
  </div>
  <div
    v-if="dirty || (editing && pending !== 'deleted')"
    class="absolute right-2.5 bottom-2.5 flex items-center gap-1.5"
  >
    <button
      v-if="dirty"
      type="button"
      data-test="discard-item"
      :aria-label="discardLabel"
      :title="discardTitle"
      class="roadmap-action border-border-subtle-default bg-card/90 text-icons-subtle-default hover:text-text-primary-default grid size-7 place-items-center rounded-lg border shadow-sm"
      @click="onDiscardClick"
    >
      <PhArrowCounterClockwise :size="13" />
    </button>
    <button
      v-if="editing && pending !== 'deleted'"
      type="button"
      data-test="duplicate-item"
      :aria-label="`Duplicate ${item.title}`"
      title="Duplicate item"
      class="roadmap-action border-border-subtle-default bg-card/90 text-icons-subtle-default hover:text-text-primary-default grid size-7 place-items-center rounded-lg border shadow-sm"
      @click="onDuplicateClick"
    >
      <PhCopy :size="13" />
    </button>
  </div>
  <span
    v-if="draggable"
    data-test="drag-handle"
    class="roadmap-drag-handle absolute right-2 top-2 z-10 grid size-8 touch-none place-items-center rounded-lg text-icons-subtle-default transition-colors"
    role="button"
    tabindex="0"
    aria-label="Drag to reorder"
    title="Drag to move. Use arrow keys when focused."
    aria-description="Up and down change priority. Left and right move between visible horizons."
    @keydown.up.prevent.stop="emit('move', 'up')"
    @keydown.down.prevent.stop="emit('move', 'down')"
    @keydown.left.prevent.stop="emit('move', 'left')"
    @keydown.right.prevent.stop="emit('move', 'right')"
  >
    <PhDotsSixVertical :size="18" weight="bold" />
  </span>
  </div>
</template>

<style scoped>
.roadmap-card { cursor:pointer; }
.roadmap-card-open { position:absolute; inset:0; border:0; border-radius:inherit; background:none; padding:0; cursor:pointer; }
.roadmap-card:has(.roadmap-card-open:focus-visible) { outline:2px solid var(--color-accent-brand-default); outline-offset:3px; }
/* R4: working-copy status (from projectBoard()), edit mode only. Mirrors the existing
   .roadmap-card-active left-accent language so it reads as "part of the same system". */
.roadmap-card-pending {
  border-color: color-mix(in srgb, var(--color-accent-brand-default) 45%, transparent);
  box-shadow:
    inset 3px 0 0 var(--color-accent-brand-default),
    var(--roadmap-card-shadow);
}
.roadmap-card-deleted {
  opacity: 0.55;
}
.roadmap-card-preview {
  pointer-events: none;
}
.roadmap-card-with-cover {
  display: flex;
  min-height: 248px;
  flex-direction: column;
  justify-content: flex-end;
  isolation: isolate;
  padding: 0.75rem;
  background: color-mix(in srgb, var(--roadmap-product-accent) 16%, var(--color-surface-subtle-default));
}
.roadmap-card-cover {
  position: absolute;
  inset: 0;
  z-index: -1;
  display: block;
  overflow: hidden;
  background: color-mix(in srgb, var(--roadmap-product-accent) 18%, var(--color-surface-subtle-default));
}
.roadmap-card-cover-treatment {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.roadmap-card-cover .roadmap-cover-fill,
.roadmap-card-cover .roadmap-cover-reveal {
  filter: saturate(0.84) contrast(0.94);
}
.roadmap-card-cover-treatment {
  background:
    linear-gradient(to bottom, color-mix(in srgb, var(--roadmap-product-accent) 8%, transparent), rgb(10 14 20 / 24%)),
    color-mix(in srgb, var(--roadmap-product-accent) 10%, transparent);
}
:global(:root[data-theme='dark']) .roadmap-card-cover .roadmap-cover-fill,
:global(:root[data-theme='dark']) .roadmap-card-cover .roadmap-cover-reveal {
  filter: brightness(0.72) saturate(0.72) contrast(0.94);
}
:global(:root[data-theme='dark']) .roadmap-card-cover-treatment {
  background:
    linear-gradient(to bottom, rgb(3 7 12 / 8%), rgb(3 7 12 / 42%)),
    color-mix(in srgb, var(--roadmap-product-accent) 16%, transparent);
}
.roadmap-card-deleted .roadmap-card-cover .roadmap-cover-fill,
.roadmap-card-deleted .roadmap-card-cover .roadmap-cover-reveal {
  filter: grayscale(0.45) saturate(0.5);
}
.roadmap-card-content {
  position: relative;
  z-index: 1;
  min-width: 0;
}
.roadmap-card-content-over-cover {
  width: 100%;
  padding: 0.8rem;
  border: 1px solid color-mix(in srgb, var(--color-border-subtle-default) 72%, transparent);
  border-radius: 13px;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--roadmap-product-accent) 7%, transparent), transparent 62%),
    color-mix(in srgb, var(--color-card) 76%, transparent);
  box-shadow: 0 12px 30px rgb(10 14 20 / 20%), inset 0 1px 0 rgb(255 255 255 / 28%);
  -webkit-backdrop-filter: blur(14px) saturate(0.78);
  backdrop-filter: blur(14px) saturate(0.78);
}
.roadmap-card-content-over-cover .roadmap-card-oneliner {
  -webkit-line-clamp: 1;
}
:global(:root[data-theme='dark']) .roadmap-card-content-over-cover {
  border-color: rgb(255 255 255 / 14%);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--roadmap-product-accent) 9%, transparent), transparent 62%),
    color-mix(in srgb, var(--color-card) 74%, transparent);
  box-shadow: 0 14px 34px rgb(0 0 0 / 36%), inset 0 1px 0 rgb(255 255 255 / 10%);
}
@media (hover:hover) and (pointer:fine) { .roadmap-card-with-cover:hover .roadmap-cover-fill,.roadmap-card-with-cover:hover .roadmap-cover-reveal { filter:saturate(.94) contrast(.97); } }
@supports not ((-webkit-backdrop-filter: blur(1px)) or (backdrop-filter: blur(1px))) {
  .roadmap-card-content-over-cover { background:color-mix(in srgb,var(--color-card) 96%,transparent); }
}
@media (prefers-reduced-transparency: reduce) {
  .roadmap-card-content-over-cover { background:color-mix(in srgb,var(--color-card) 98%,transparent);-webkit-backdrop-filter:none;backdrop-filter:none; }
}
@media (prefers-contrast: more) {
  .roadmap-card-content-over-cover { border-color:var(--color-text-primary-default);background:var(--color-card);box-shadow:none; }
}
.roadmap-card-with-cover .card-open-arrow {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-border-subtle-default) 60%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-card) 80%, transparent);
  backdrop-filter: blur(8px);
}

/* The one and only way to start a drag (SortableJS's `handle` option, set from Board.vue,
   points at this class) — deliberate and discoverable, so a stray tap/click elsewhere on the
   card can never be mistaken for a reorder gesture. `touch-none` (touch-action: none) stops
   the browser's own scroll gesture from competing with a touch drag started here. */
.roadmap-drag-handle {
  cursor: grab;
}
.roadmap-drag-handle:hover {
  background: var(--color-surface-subtle-default);
  color: var(--color-text-primary-default);
}
.roadmap-drag-handle:active,
.roadmap-sortable-chosen .roadmap-drag-handle {
  cursor: grabbing;
  color: var(--color-accent-brand-default);
}
</style>
