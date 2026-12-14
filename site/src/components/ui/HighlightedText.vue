<script setup lang="ts">
import { computed } from 'vue';
import { parseSearchQuery } from '../../lib/filters';

// `words` are extra whole words to mark: the ones a typo in the query matched instead.
const props = defineProps<{ text: string; query?: string; words?: string[] }>();

// Marks what search matched: loose words from the start of a word, quoted phrases whole and in
// order (across punctuation, as search normalizes it), and `words` whole.
const pattern = computed(() => {
  const { terms, phrases } = parseSearchQuery(props.query ?? '');
  const sources = [
    ...phrases.map((p) => `\\b${p.words.split(' ').join('[^a-z0-9]+')}${p.open ? '' : '\\b'}`),
    ...terms.map((term) => `\\b${term}`),
    ...(props.words ?? []).map((word) => `\\b${word}\\b`),
  ].sort((a, b) => b.length - a.length);
  return sources.length ? new RegExp(sources.join('|'), 'gi') : null;
});

const segments = computed(() => {
  if (!props.text || !pattern.value) return [{ text: props.text, mark: false }];
  const parts: { text: string; mark: boolean }[] = [];
  let lastIndex = 0;
  for (const match of props.text.matchAll(pattern.value)) {
    const index = match.index ?? 0;
    if (!match[0]) continue;
    if (index > lastIndex) parts.push({ text: props.text.slice(lastIndex, index), mark: false });
    parts.push({ text: match[0], mark: true });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < props.text.length) parts.push({ text: props.text.slice(lastIndex), mark: false });
  return parts.length ? parts : [{ text: props.text, mark: false }];
});
</script>

<template>
  <template v-for="(segment, i) in segments" :key="i">
    <mark v-if="segment.mark" class="roadmap-search-mark">{{ segment.text }}</mark>
    <span v-else>{{ segment.text }}</span>
  </template>
</template>

<style scoped>
.roadmap-search-mark {
  background-color: var(--color-surface-transparent-orange-25);
  background: color-mix(in srgb, var(--color-accent-brand-default) 22%, transparent);
  color: inherit;
}
</style>
