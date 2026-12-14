// Pure filter / search / group logic for the board. No DOM, fully unit-tested.
import { LEVELS, STAGES } from './schema';
import { matchesActivity, activityLabel, type ActivityFilter } from './activityFilter';
import type { ItemHistory } from './itemHistory';

export interface ItemLinkVM {
  image?: boolean;
  label: string;
  kind: string;
  href: string;
  target: string;
  /** Resolved document title (doc links only; null when unresolvable). */
  title: string | null;
}

export interface ItemVM extends ItemHistory {
  startDate?: string | null;
  endDate?: string | null;
  cover?: string | null;
  coverPosition?: string | null;
  coverFraming?: number | null;
  id: string;
  title: string;
  product: string;
  horizon: string;
  stage: string;
  owner: string;
  impact: string | null;
  effort: string | null;
  visibility: string;
  order: number;
  tags: string[];
  themes: string[];
  oneliner: string;
  outcome: string;
  /** Complete audience-filtered source for item readers; never exported to shares. */
  readingBody?: string;
  /** Body sections for the drawer (plain text, line breaks preserved), placeholders excluded. */
  sections: { heading: string; text: string; markdown?: string }[];
  /** GitHub edit link for the source markdown (null on public builds). */
  editUrl: string | null;
  links: ItemLinkVM[];
  /** Precomputed lowercase search haystack (id + item markdown + backing docs + tags + internal owner). */
  text: string;
  href: string;
}

export type SortKey = 'manual' | 'impact' | 'effort' | 'updated' | 'title';
export const ANY_ASSET_KEY = 'asset:any';

export interface AssetFilterOption {
  key: string;
  label: string;
  count: number;
}

export interface StageFilterOption {
  value: string;
  count: number;
}

export interface LevelFilterOption {
  value: string;
  count: number;
}

export interface TagFilterOption {
  token: string;
  label: string;
  count: number;
  theme: boolean;
}

const LEVEL_RANK: Record<string, number> = { High: 3, Medium: 2, Low: 1 };

/** Sort a copy of items by the chosen key (falls back to manual board order). */
export function sortItems(items: ItemVM[], key: SortKey): ItemVM[] {
  const byOrder = (a: ItemVM, b: ItemVM) => a.order - b.order || a.id.localeCompare(b.id);
  const arr = [...items];
  switch (key) {
    case 'impact':
      return arr.sort((a, b) => (LEVEL_RANK[b.impact ?? ''] ?? 0) - (LEVEL_RANK[a.impact ?? ''] ?? 0) || byOrder(a, b));
    case 'effort':
      return arr.sort((a, b) => (LEVEL_RANK[a.effort ?? ''] ?? 9) - (LEVEL_RANK[b.effort ?? ''] ?? 9) || byOrder(a, b));
    case 'updated':
      return arr.sort((a, b) => (b.updated || '').localeCompare(a.updated || '') || byOrder(a, b));
    case 'title':
      return arr.sort((a, b) => a.title.localeCompare(b.title));
    case 'manual':
    default:
      return arr.sort(byOrder);
  }
}

/** Hygiene presets — the README's weekly scan, as filters (internal builds only). */
export type HygieneKey = 'no-owner' | 'now-early' | 'stale-later';
export const HYGIENE_PRESETS: { key: HygieneKey; label: string }[] = [
  { key: 'no-owner', label: 'No owner' },
  { key: 'now-early', label: 'Now, but still early stage' },
  { key: 'stale-later', label: 'Stale Later (90+ days)' },
];
const EARLY_STAGES = new Set(['Discovery', 'Validation', 'Shaping']);

/** `staleCutoff` is an ISO date (yyyy-mm-dd); items not updated since count as stale. */
export function matchesHygiene(it: ItemVM, key: HygieneKey, staleCutoff: string): boolean {
  switch (key) {
    case 'no-owner':
      return !it.owner || /^(unassigned|tbd|\?+)$/i.test(it.owner.trim());
    case 'now-early':
      return it.horizon === 'Now' && EARLY_STAGES.has(it.stage);
    case 'stale-later':
      return it.horizon === 'Later' && (!it.updated || it.updated < staleCutoff);
  }
}

export interface FilterState {
  layout?: 'board' | 'timeline';
  timeline?: import('./timeline').TimelineSettings;
  activity?: ActivityFilter | null;
  q: string;
  owner?: string | null;
  product: string | null;
  stage: string[];
  impact: string[];
  effort: string[];
  assets: string[];
  visibility: string | null;
  hygiene: HygieneKey | null;
  tags: string[];
  group: 'horizon' | 'product';
}

export type ActiveFilterChipKind =
  | 'activity'
  | 'q'
  | 'owner'
  | 'product'
  | 'stage'
  | 'impact'
  | 'effort'
  | 'asset'
  | 'visibility'
  | 'hygiene'
  | 'tag';

export interface ActiveFilterChip {
  key: string;
  kind: ActiveFilterChipKind;
  value: string;
  label: string;
}

export const emptyFilters = (): FilterState => ({
  q: '',
  activity: null,
  owner: null,
  product: null,
  stage: [],
  impact: [],
  effort: [],
  assets: [],
  visibility: null,
  hygiene: null,
  tags: [],
  group: 'horizon',
});

const stopWords = new Set(['a', 'an', 'and', 'for', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'with']);

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function searchTerms(q: string): string[] {
  const rawTerms = normalizeSearchText(q).split(/\s+/).filter(Boolean);
  const meaningfulTerms = rawTerms.filter((term) => !stopWords.has(term));
  return [...new Set(meaningfulTerms.length ? meaningfulTerms : rawTerms)];
}

/** A quoted part of the query. Its words match whole and in order; `open` while the closing quote is still to come. */
export interface SearchPhrase {
  words: string;
  open: boolean;
}

/** The query as loose words (each matches the start of a word, typos allowed) and "quoted" phrases (exact). */
export function parseSearchQuery(q: string): { terms: string[]; phrases: SearchPhrase[] } {
  const phrases: SearchPhrase[] = [];
  const rest = q.replace(/["“”]([^"“”]*)(["“”]?)/g, (_match, inner: string, close: string) => {
    const words = normalizeSearchText(inner);
    if (words && !phrases.some((p) => p.words === words)) phrases.push({ words, open: !close });
    return ' ';
  });
  return { terms: rest.trim() ? searchTerms(rest) : [], phrases };
}

/** Whether `text` (already normalized) holds the phrase as whole words; an open phrase may end mid-word. */
function hasPhrase(text: string, phrase: SearchPhrase): boolean {
  return ` ${text} `.includes(` ${phrase.words}${phrase.open ? '' : ' '}`);
}

/** The same search with every typo-matched word quoted, so it only matches as written. */
export function exactSearchQuery(search: Pick<SearchContext, 'terms' | 'phrases' | 'closeMatches'>): string {
  const corrected = new Set((search.closeMatches ?? []).map((m) => m.term));
  return [
    ...(search.phrases ?? []).map((p) => `"${p.words}"`),
    ...search.terms.map((t) => (corrected.has(t) ? `"${t}"` : t)),
  ].join(' ');
}

export function buildSearchText(parts: {
  id: string;
  title: string;
  oneliner: string;
  bodyText: string;
  backingText?: readonly string[];
  tags: readonly string[];
  themes: readonly string[];
  owner?: string;
}, includeOwner = true): string {
  return [
    parts.id,
    parts.title,
    parts.oneliner,
    parts.bodyText,
    ...(parts.backingText ?? []),
    parts.tags.join(' '),
    parts.themes.join(' '),
    includeOwner ? (parts.owner ?? '') : '',
  ].join(' ').toLowerCase();
}

/** A tag token; `theme:x` matches an item's themes, otherwise its plain tags. */
export function matchesTag(it: ItemVM, tag: string): boolean {
  return tag.startsWith('theme:') ? it.themes.includes(tag.slice(6)) : it.tags.includes(tag);
}

export function assetKey(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'resource';
}

export function assetLabelFromKey(key: string): string {
  if (key === ANY_ASSET_KEY) return 'Any resource';
  return key
    .split('-')
    .filter(Boolean)
    .map((part) => (part === 'prd' ? 'PRD' : part[0]!.toUpperCase() + part.slice(1)))
    .join(' ');
}

export function itemAssetKeys(it: Pick<ItemVM, 'links'>): string[] {
  return [...new Set(it.links.map((ln) => assetKey(ln.label)))];
}

export function assetOptionsForItems(items: ItemVM[], selected: readonly string[] = []): AssetFilterOption[] {
  const counts = new Map<string, { label: string; count: number }>();
  let anyCount = 0;
  for (const it of items) {
    if (it.links.length) anyCount += 1;
    for (const ln of it.links) {
      const key = assetKey(ln.label);
      const current = counts.get(key);
      counts.set(key, { label: current?.label ?? ln.label, count: (current?.count ?? 0) + 1 });
    }
  }
  for (const key of selected) {
    if (key !== ANY_ASSET_KEY && !counts.has(key)) counts.set(key, { label: assetLabelFromKey(key), count: 0 });
  }

  const options = [...counts.entries()]
    .map(([key, value]) => ({ key, ...value }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  return anyCount || selected.includes(ANY_ASSET_KEY)
    ? [{ key: ANY_ASSET_KEY, label: 'Any resource', count: anyCount }, ...options]
    : options;
}

export function assetOptionsForFilters(items: ItemVM[], f: FilterState, search?: SearchContext): AssetFilterOption[] {
  const base = filterItems(items, { ...f, assets: [] }, search);
  const counts = new Map<string, { label: string; count: number }>();
  let anyCount = 0;
  for (const it of base) {
    if (it.links.length) anyCount += 1;
    for (const ln of it.links) {
      const key = assetKey(ln.label);
      const current = counts.get(key);
      counts.set(key, { label: current?.label ?? ln.label, count: 0 });
    }
  }
  for (const key of f.assets) {
    if (key !== ANY_ASSET_KEY && !counts.has(key)) counts.set(key, { label: assetLabelFromKey(key), count: 0 });
  }

  const selectedSpecific = f.assets.filter((asset) => asset !== ANY_ASSET_KEY);
  const selectedCount = f.assets.length ? filterItems(items, f, search).length : 0;
  for (const [key, option] of counts) {
    option.count = f.assets.includes(key)
      ? selectedCount
      : filterItems(items, { ...f, assets: [...selectedSpecific, key] }, search).length;
  }

  const options = [...counts.entries()]
    .map(([key, value]) => ({ key, ...value }))
    .filter((option) => option.count > 0 || f.assets.includes(option.key))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const showAny = f.assets.includes(ANY_ASSET_KEY) || (!selectedSpecific.length && anyCount > 0);
  const anyOption = showAny
    ? [{
        key: ANY_ASSET_KEY,
          label: 'Any resource',
          count: f.assets.includes(ANY_ASSET_KEY)
          ? selectedCount
          : filterItems(items, { ...f, assets: [ANY_ASSET_KEY] }, search).length,
      }]
    : [];
  return [...anyOption, ...options];
}

export function stageOptionsForItems(items: ItemVM[], selected: readonly string[] = []): StageFilterOption[] {
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.stage, (counts.get(it.stage) ?? 0) + 1);
  for (const stage of selected) if (!counts.has(stage)) counts.set(stage, 0);
  return (STAGES as readonly string[])
    .filter((stage) => counts.has(stage))
    .map((stage) => ({ value: stage, count: counts.get(stage) ?? 0 }));
}

export function levelOptionsForItems(
  items: ItemVM[],
  key: 'impact' | 'effort',
  selected: readonly string[] = [],
): LevelFilterOption[] {
  const counts = new Map<string, number>();
  for (const it of items) {
    const value = it[key];
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  for (const value of selected) if (!counts.has(value)) counts.set(value, 0);
  return (LEVELS as readonly string[])
    .map((value) => ({ value, count: counts.get(value) ?? 0 }))
    .filter((option) => option.count > 0 || selected.includes(option.value));
}

export function tagOptionsForItems(items: ItemVM[], selected: readonly string[] = []): TagFilterOption[] {
  const counts = new Map<string, { label: string; count: number; theme: boolean }>();
  for (const it of items) {
    for (const theme of it.themes) {
      const token = `theme:${theme}`;
      const current = counts.get(token);
      counts.set(token, { label: theme, theme: true, count: (current?.count ?? 0) + 1 });
    }
    for (const tag of it.tags) {
      const current = counts.get(tag);
      counts.set(tag, { label: tag, theme: false, count: (current?.count ?? 0) + 1 });
    }
  }
  for (const token of selected) {
    if (counts.has(token)) continue;
    counts.set(token, {
      label: token.startsWith('theme:') ? token.slice(6) : token,
      theme: token.startsWith('theme:'),
      count: 0,
    });
  }

  return [...counts.entries()]
    .map(([token, option]) => ({ token, ...option }))
    .sort((a, b) => Number(b.theme) - Number(a.theme) || b.count - a.count || a.label.localeCompare(b.label));
}

export function tagOptionsForFilters(items: ItemVM[], f: FilterState, search?: SearchContext): TagFilterOption[] {
  const base = filterItems(items, { ...f, tags: [] }, search);
  const candidates = new Map<string, { label: string; count: number; theme: boolean }>();
  for (const it of base) {
    for (const theme of it.themes) candidates.set(`theme:${theme}`, { label: theme, theme: true, count: 0 });
    for (const tag of it.tags) candidates.set(tag, { label: tag, theme: false, count: 0 });
  }
  for (const token of f.tags) {
    if (candidates.has(token)) continue;
    candidates.set(token, {
      label: token.startsWith('theme:') ? token.slice(6) : token,
      theme: token.startsWith('theme:'),
      count: 0,
    });
  }

  const selectedCount = f.tags.length ? filterItems(items, f, search).length : 0;
  for (const [token, option] of candidates) {
    option.count = f.tags.includes(token)
      ? selectedCount
      : filterItems(items, { ...f, tags: [...f.tags, token] }, search).length;
  }

  return [...candidates.entries()]
    .map(([token, option]) => ({ token, ...option }))
    .filter((option) => option.count > 0 || f.tags.includes(option.token))
    .sort((a, b) => Number(b.theme) - Number(a.theme) || b.count - a.count || a.label.localeCompare(b.label));
}

/** ISO date `days` ago — the default staleness cutoff. */
export function staleCutoff(days = 90, now = Date.now()): string {
  return new Date(now - days * 86_400_000).toISOString().slice(0, 10);
}

export function matchesStructuredFilters(it: ItemVM, f: FilterState, cutoff = staleCutoff()): boolean {
  if (!matchesActivity(it, f.activity)) return false;
  if (f.owner && it.owner !== f.owner) return false;
  if (f.product && it.product !== f.product) return false;
  if (f.stage.length && !f.stage.includes(it.stage)) return false;
  if (f.impact.length && (!it.impact || !f.impact.includes(it.impact))) return false;
  if (f.effort.length && (!it.effort || !f.effort.includes(it.effort))) return false;
  if (f.assets.length) {
    const keys = itemAssetKeys(it);
    const specificAssets = f.assets.filter((asset) => asset !== ANY_ASSET_KEY);
    if (f.assets.includes(ANY_ASSET_KEY) && !it.links.length) return false;
    if (specificAssets.length && !specificAssets.every((asset) => keys.includes(asset))) return false;
  }
  if (f.visibility && it.visibility !== f.visibility) return false;
  if (f.hygiene && !matchesHygiene(it, f.hygiene, cutoff)) return false;
  for (const t of f.tags) if (!matchesTag(it, t)) return false;
  return true;
}

export interface CloseMatch {
  term: string;
  words: string[];
}

export interface SearchContext {
  query: string;
  terms: string[];
  items: ItemVM[];
  ids: Set<string> | null;
  /** Quoted parts of the query, matched exactly. */
  phrases?: SearchPhrase[];
  /** Set when a word only matched through a typo, so the board can say what it searched for. */
  closeMatches?: CloseMatch[];
}

const normalizedTextCache = new WeakMap<ItemVM, string>();
const searchIndexCache = new WeakMap<ItemVM[], SearchIndex>();

/** Shortest query word that may match through a typo; shorter words only match as written. */
export const TYPO_MIN_LENGTH = 5;

function normalizedItemText(it: ItemVM): string {
  const cached = normalizedTextCache.get(it);
  if (cached != null) return cached;
  const normalized = normalizeSearchText(
    buildSearchText({
      id: it.id,
      title: it.title,
      oneliner: it.oneliner,
      bodyText: it.text,
      tags: it.tags,
      themes: it.themes,
      owner: it.owner,
    }),
  );
  normalizedTextCache.set(it, normalized);
  return normalized;
}

/** Every word on the board, with the items it appears in. */
interface SearchIndex {
  words: string[];
  itemsByWord: Map<string, Set<string>>;
}

function searchIndexFor(items: ItemVM[]): SearchIndex {
  const cached = searchIndexCache.get(items);
  if (cached) return cached;
  const itemsByWord = new Map<string, Set<string>>();
  for (const it of items) {
    for (const word of normalizedItemText(it).split(' ')) {
      if (!word) continue;
      let ids = itemsByWord.get(word);
      if (!ids) itemsByWord.set(word, (ids = new Set()));
      ids.add(it.id);
    }
  }
  const index = { words: [...itemsByWord.keys()], itemsByWord };
  searchIndexCache.set(items, index);
  return index;
}

// Only a single substitution, insertion, deletion or adjacent transposition
// is allowed. Compare the suffix once at the first difference, even for long words.
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/**
 * Items holding a word that starts with `term`. Only a word the board doesn't contain at all
 * falls back to typos, one edit away from a whole word, and reports the words it used. So
 * "improt" finds "import", but "brand" never widens to "grand" and "ctv" never matches "ct".
 */
function itemsForTerm(index: SearchIndex, term: string): { ids: Set<string>; closeWords: string[] } {
  const ids = new Set<string>();
  const add = (word: string) => index.itemsByWord.get(word)!.forEach((id) => ids.add(id));
  for (const word of index.words) if (word.startsWith(term)) add(word);
  if (ids.size || term.length < TYPO_MIN_LENGTH) return { ids, closeWords: [] };
  const closeWords = index.words.filter((word) => withinOneEdit(term, word));
  closeWords.forEach(add);
  return { ids, closeWords };
}

export function createSearchContext(items: ItemVM[], q: string): SearchContext {
  const query = q.trim();
  if (!query) return { query: '', terms: [], phrases: [], items, ids: null };
  const { terms, phrases } = parseSearchQuery(query);
  const normalizedQuery = normalizeSearchText(query);
  const exactIdMatches = items.filter((it) => normalizeSearchText(it.id) === normalizedQuery);
  if (exactIdMatches.length) {
    return {
      query,
      terms,
      phrases,
      items: exactIdMatches,
      ids: new Set(exactIdMatches.map((it) => it.id)),
    };
  }

  // Every quoted phrase has to appear as written, and every other word has to match a word on
  // the item from its start, or a near miss. A query with no words (only punctuation) matches nothing.
  const index = searchIndexFor(items);
  const closeMatches: CloseMatch[] = [];
  const candidates = phrases.length ? items.filter((it) => phrases.every((p) => hasPhrase(normalizedItemText(it), p))) : items;
  let ids = new Set(candidates.map((it) => it.id));
  if (!terms.length && !phrases.length) ids.clear();
  for (const term of terms) {
    if (!ids.size) break;
    const matches = itemsForTerm(index, term);
    if (matches.closeWords.length) closeMatches.push({ term, words: matches.closeWords });
    ids = new Set([...ids].filter((id) => matches.ids.has(id)));
  }
  // Items matching in their title come first, then in their summary or labels, then anywhere.
  const forms = terms.map((term) => [term, ...(closeMatches.find((m) => m.term === term)?.words ?? [])]);
  const hasAll = (text: string) => {
    const normalized = normalizeSearchText(text);
    const padded = ` ${normalized}`;
    return (
      phrases.every((p) => hasPhrase(normalized, p)) &&
      forms.every((words) => words.some((word) => padded.includes(` ${word}`)))
    );
  };
  const tier = (it: ItemVM) =>
    hasAll(`${it.id} ${it.title}`) ? 0 : hasAll(`${it.oneliner} ${it.tags.join(' ')} ${it.themes.join(' ')}`) ? 1 : 2;
  const result = items
    .filter((it) => ids.has(it.id))
    .map((it) => ({ it, rank: tier(it) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ it }) => it);
  return {
    query,
    terms,
    phrases,
    items: result,
    ids: new Set(result.map((it) => it.id)),
    closeMatches: result.length ? closeMatches : [],
  };
}

function narrowSearchContextToItems(search: SearchContext, items: ItemVM[]): ItemVM[] {
  if (!search.query) return items;
  if (search.items === items) return search.items;
  const allowed = new Set(items.map((it) => it.id));
  return search.items.filter((it) => allowed.has(it.id));
}

export function searchItems(items: ItemVM[], q: string, search?: SearchContext): ItemVM[] {
  const query = q.trim();
  if (!query) return items;
  const context = search && search.query === query ? search : createSearchContext(items, query);
  return narrowSearchContextToItems(context, items);
}

export function filterItems(items: ItemVM[], f: FilterState, search?: SearchContext): ItemVM[] {
  const query = f.q.trim();
  if (!query) return items.filter((it) => matchesStructuredFilters(it, f));
  const context = search && search.query === query ? search : createSearchContext(items, query);
  return narrowSearchContextToItems(context, items).filter((it) => matchesStructuredFilters(it, f));
}

/** Group into buckets keyed by `keys` (empty buckets preserved, in order). */
export function groupItems(
  items: ItemVM[],
  keys: readonly string[],
  keyFn: (it: ItemVM) => string,
): Record<string, ItemVM[]> {
  const out: Record<string, ItemVM[]> = {};
  for (const k of keys) out[k] = [];
  for (const it of items) (out[keyFn(it)] ??= []).push(it);
  return out;
}

export function activeFilterCount(f: FilterState): number {
  return (
    (f.activity ? 1 : 0) +
    (f.owner ? 1 : 0) +
    (f.q ? 1 : 0) +
    (f.product ? 1 : 0) +
    f.stage.length +
    f.impact.length +
    f.effort.length +
    f.assets.length +
    (f.visibility ? 1 : 0) +
    (f.hygiene ? 1 : 0) +
    f.tags.length
  );
}

export function activeFilterChips(f: FilterState): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  if (f.activity) chips.push({ key: "activity", kind: "activity", value: "activity", label: activityLabel(f.activity) });
  if (f.owner) chips.push({ key: `owner:${f.owner}`, kind: 'owner', value: f.owner, label: `Owner: ${f.owner}` });
  const q = f.q.trim();
  if (q) chips.push({ key: `q:${q}`, kind: 'q', value: q, label: `“${q}”` });
  if (f.product) chips.push({ key: `product:${f.product}`, kind: 'product', value: f.product, label: `Product: ${f.product}` });
  for (const stage of f.stage) chips.push({ key: `stage:${stage}`, kind: 'stage', value: stage, label: `Stage: ${stage}` });
  for (const impact of f.impact) chips.push({ key: `impact:${impact}`, kind: 'impact', value: impact, label: `Impact: ${impact}` });
  for (const effort of f.effort) chips.push({ key: `effort:${effort}`, kind: 'effort', value: effort, label: `Effort: ${effort}` });
  for (const asset of f.assets) chips.push({ key: `asset:${asset}`, kind: 'asset', value: asset, label: `Resource: ${assetLabelFromKey(asset)}` });
  if (f.visibility) {
    chips.push({ key: `visibility:${f.visibility}`, kind: 'visibility', value: f.visibility, label: `Visibility: ${f.visibility}` });
  }
  if (f.hygiene) {
    const preset = HYGIENE_PRESETS.find((p) => p.key === f.hygiene);
    chips.push({ key: `hygiene:${f.hygiene}`, kind: 'hygiene', value: f.hygiene, label: preset?.label ?? f.hygiene });
  }
  for (const tag of f.tags) {
    chips.push({
      key: `tag:${tag}`,
      kind: 'tag',
      value: tag,
      label: tag.startsWith('theme:') ? `Theme: ${tag.slice(6)}` : tag,
    });
  }
  return chips;
}
