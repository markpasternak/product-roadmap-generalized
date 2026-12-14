<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { ChangeSummary } from '../../lib/edit/fieldLabels';
const props = withDefaults(defineProps<{
  detail?: string;
  dirty?: number;
  pending?: boolean;
  error?: string | null;
  saveState?: string;
  publication?: { sha?: string; stage?: string; htmlUrl?: string } | null;
  summary?: ChangeSummary;
  issues?: { id: string; field: string; message: string; title: string }[];
  blockedReason?: string;
  workspaceError?: boolean;
  blocked?: boolean;
  discardBlocked?: boolean;
  authExpired?: boolean;
}>(), { detail: 'Saved on this device', dirty: 0, pending: false, error: null, publication: null, blocked: false, discardBlocked: false, saveState: 'saved' });
const emit = defineEmits<{ dismiss: []; publish: []; discard: []; retry: []; signin: []; 'retry-save': []; 'retry-workspace': []; review: [id: string, field?: string] }>();
const dismissed = ref(false);
function dismiss() { dismissed.value = true; emit('dismiss'); }
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => [props.publication?.sha, props.publication?.stage], () => {
  dismissed.value = false;
  clearTimeout(timer);
  if (props.publication?.stage === 'live') timer = setTimeout(dismiss, 6000);
}, { immediate: true });
onUnmounted(() => clearTimeout(timer));
const showPublication = computed(() => !!props.publication && !dismissed.value);
const saving = computed(() => props.saveState === 'saving');
const localOnly = computed(() => props.saveState === 'local');
const visible = computed(() => props.dirty || props.pending || props.error || props.workspaceError || showPublication.value || saving.value || localOnly.value || props.saveState === 'conflict');
const scope = computed(() => {
  if (!props.summary) return `${props.dirty} ${props.dirty === 1 ? 'change' : 'changes'}`;
  const count = props.summary.edited.length + props.summary.created.length + props.summary.deleted.length;
  return [count ? `${count} ${count === 1 ? 'item' : 'items'}` : '', props.summary.resources ? `${props.summary.resources} file changes` : '', props.summary.reorderLanes ? 'priorities' : ''].filter(Boolean).join(' · ');
});
const commit = computed(() => {
  const sha = props.publication?.sha;
  return sha && /^[a-f0-9]{40}$/.test(sha) ? { href: "https://github.com/markpasternak/product-roadmap-generalized/commit/" + sha, short: sha.slice(0, 7) } : null;
});
const publicationText = computed(() => props.publication?.stage === 'live'
  ? (props.dirty ? 'Earlier changes are live' : 'Your changes are live')
  : props.publication?.stage === 'failed'
    ? 'Changes saved to Git · site update failed'
    : props.publication?.stage === 'no_build'
      ? 'Changes saved to Git · live update not confirmed'
      : props.publication?.stage === 'superseded'
          ? 'Changes saved to Git · waiting for the newer build'
          : 'Changes saved to Git · updating the site…');
const primary = computed(() => props.pending ? 'Publishing your changes…'
  : props.dirty ? `${props.dirty} unpublished ${props.dirty === 1 ? 'change' : 'changes'}`
    : showPublication.value ? publicationText.value
      : localOnly.value ? 'Account update pending'
        : saving.value ? 'Saving workspace…' : 'No unpublished changes');
</script>
<template>
  <div v-if="visible" class="save-status" data-test="save-status">
    <div class="save-status-copy">
      <p role="status" aria-live="polite" class="save-status-primary">{{ primary }}</p>
      <p v-if="dirty && !pending" class="save-status-secondary">{{ detail.replace(/[.…]+$/, '') }}. Publish to update the roadmap.</p>
      <p v-else-if="localOnly" class="save-status-secondary">{{ detail }}. The account copy has not updated yet.</p>
      <p v-if="error" data-test="save-error" role="alert" class="save-status-error" :class="{ 'sr-only': issues?.length }">
        {{ error }}
      </p>
      <ul v-if="issues?.length" class="save-status-issues" aria-label="Fields to fix">
        <li v-for="issue in issues" :key="`${issue.id}:${issue.field}`"><button type="button" class="save-status-link" @click="emit('review', issue.id, issue.field)">{{ issue.title }} · {{ issue.message }}</button></li>
      </ul>
      <p v-if="blockedReason && !pending" class="save-status-secondary">{{ blockedReason }} <button v-if="workspaceError" type="button" class="save-status-link" @click="emit('retry-workspace')">Retry loading workspace</button></p>
      <div v-if="showPublication && !pending" class="save-status-secondary publication-status">
        <span v-if="dirty" role="status">{{ publicationText }}</span>
        <a v-if="commit" :href="commit.href" target="_blank" rel="noopener noreferrer" :aria-label="'View commit ' + commit.short + ' on GitHub'">Commit <code>{{ commit.short }}</code></a>
        <span v-if="publication?.stage === 'no_build'">Your changes are safe. You can keep working.</span>
        <a v-if="publication?.htmlUrl" :href="publication.htmlUrl" target="_blank" rel="noopener">View build</a>
        <button v-if="publication?.stage === 'failed' || publication?.stage === 'no_build'" type="button" class="save-status-link" @click="$emit('retry')">Check again</button>
        <button type="button" class="save-status-link" aria-label="Dismiss publication status" @click="dismiss">Dismiss</button>
      </div>
      <details v-if="dirty && summary" class="save-status-review">
        <summary>Review all changes · {{ scope }}</summary>
        <div class="save-status-review-body">
          <article v-for="item in summary.edited" :key="item.id">
            <button type="button" class="save-status-link" @click="emit('review', item.id)">Edited · {{ item.title }}</button>
            <dl v-for="change in item.changes" :key="change.label"><dt>{{ change.label }}</dt><dd><div class="save-status-before"><span>Before</span><span>{{ change.before || 'Empty' }}</span></div>
                <div class="save-status-after"><span>After</span><span>{{ change.after || 'Empty' }}</span></div>
              </dd></dl>
          </article>
          <p v-for="item in summary.created" :key="item.id"><button type="button" class="save-status-link" @click="emit('review', item.id)">New · {{ item.title || 'Untitled item' }}</button></p>
          <p v-for="(item, i) in summary.deleted" :key="`d-${i}`">Will delete · {{ item.title }}</p>
          <p v-if="summary.reorderLanes">Priority changed in {{ summary.reorderLanes }} {{ summary.reorderLanes === 1 ? 'lane' : 'lanes' }}</p>
          <p v-if="summary.resources">{{ summary.resources }} file {{ summary.resources === 1 ? 'change' : 'changes' }}</p>
        </div>
      </details>
    </div>
    <div class="save-status-actions">
      <button v-if="authExpired" type="button" class="save-status-publish" data-test="sign-in-again" :disabled="pending" @click="$emit('signin')">Sign in with GitHub</button>
      <button v-if="localOnly && !authExpired" type="button" class="save-status-link" @click="$emit('retry-save')">Retry saving</button>
      <button v-if="dirty" type="button" class="save-status-discard" :disabled="pending || discardBlocked" :title="discardBlocked ? 'Finish uploads or resolve the pending publication or draft conflict first' : undefined" @click="$emit('discard')">Discard all draft changes…</button>
      <button v-if="(dirty || error) && !authExpired" type="button" data-test="sync" class="save-status-publish" :disabled="pending || blocked" @click="$emit('publish')">{{ pending ? 'Publishing…' : error ? 'Retry publication' : `Publish all changes · ${scope}` }}</button>
    </div>
  </div>
</template>
<style scoped>
.save-status { display:flex; align-items:center; justify-content:space-between; gap:1rem; padding:1rem 1.25rem; background:var(--color-card); color:var(--color-text-primary-default); border-top:1px solid var(--color-border-subtle-default); font-size:.8125rem; }
.save-status-copy { min-width:0; flex:1; }
.save-status p { margin:0; }
.save-status-primary { font-weight:600; }
.save-status-secondary,.save-status-review { color:var(--color-text-subtle-default); margin-top:.35rem !important; line-height:1.5; }
.publication-status { display:flex; flex-wrap:wrap; gap:.4rem .75rem; }
.save-status-error { color:var(--color-feedback-error-text-independent-default); margin-top:.35rem !important; }
.save-status-link,.save-status-secondary a { color:var(--color-accent-brand-default); text-decoration:underline; text-underline-offset:3px; }
.save-status-link { background:transparent; border:0; cursor:pointer; padding:0; }
.save-status-error button { margin-left:.5rem; }
.save-status-review summary { cursor:pointer; width:fit-content; min-height:28px; }
.save-status-review-body { padding:.4rem 0; max-height:12rem; overflow:auto; }
.save-status-review-body p { padding:.15rem 0; }
.save-status-review-body article { margin:.5rem 0; }
.save-status-review-body dl { margin:.4rem 0; padding-left:.6rem; border-left:2px solid var(--color-border-subtle-default); }
.save-status-review-body dt { font-weight:600; }
.save-status-review-body dd { white-space:pre-wrap; overflow-wrap:anywhere; }
.save-status-before { color:var(--color-text-subtle-default); }
.save-status-issues { margin:.5rem 0; padding:0; list-style:none; max-height:min(24dvh,12rem); overflow:auto; }
.save-status-issues button { text-align:left; padding:.3rem 0; }
.save-status-actions { display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; }
.save-status-publish,.save-status-discard { min-height:40px; padding:.6rem .9rem; border-radius:8px; border:1px solid var(--color-border-subtle-default); background:transparent; color:var(--color-text-primary-default); font-size:inherit; font-weight:500; cursor:pointer; }
.save-status-publish { border-color:var(--color-accent-brand-default); background:var(--color-accent-brand-default); color:var(--color-text-primary-inverted-default); }
button:disabled { opacity:.5; cursor:default; }
button:focus-visible,summary:focus-visible,a:focus-visible { outline:2px solid var(--color-accent-brand-default); outline-offset:3px; }
@media(max-width:640px) { .save-status { align-items:stretch; flex-direction:column; padding:1rem; } .save-status-actions { justify-content:flex-end; } }
.save-status-review-body dd {
  margin: 0.25rem 0 0;
}
.save-status-before, .save-status-after {
  display: grid;
  grid-template-columns: 3.5rem minmax(0, 1fr);
  gap: 0.4rem;
  padding: 0.2rem 0;
}
.save-status-after {
  color: var(--color-text-primary-default);
}
.save-status-before > :first-child, .save-status-after > :first-child {
  font-weight: 600;
}
.publication-status code {
  font-variant-numeric: tabular-nums;
}
</style>
