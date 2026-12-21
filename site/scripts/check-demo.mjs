// Prevent an upstream application refresh from publishing corporate content.
import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';

const root = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../..'));
const forbidden = /seenthis|seenthis-ab|\b(?:CM|CORE|INFRA|DATA|STUDIO)-\d{3}\b/i;
const products = new Set(['Music App', 'Podcasts & Audiobooks', 'Spotify for Artists', 'Ads Platform', 'Core Platform & Data']);
// Only fictional initiative IDs belong in demo content. Keep this independent
// of the upstream catalogue so a new product cannot require a denylist update.
const demoPrefixes = new Set(['MUSIC', 'TALK', 'ARTISTS', 'ADS', 'PLATFORM']);
const textual = new Set(['.html', '.json', '.js', '.css', '.svg', '.md', '.txt', '.csv', '.ts', '.vue', '.astro', '.mdx', '.tsv', '.xml', '.yaml', '.yml', '.mjs']);
let checked = 0;
async function walk(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symlink: ${relative(root, path)}`);
    if (entry.isDirectory()) { await walk(path); continue; }
    if (!textual.has(extname(path).toLowerCase())) continue;
    const text = await readFile(path, 'utf8');
    if (forbidden.test(text)) throw new Error(`Non-demo reference: ${relative(root, path)}`);
    if (!path.startsWith(resolve(root, 'site/src') + '/')) {
      for (const [, prefix] of text.matchAll(/\b([A-Z][A-Z0-9]{1,14})-\d{3,}\b/g)) {
        if (prefix !== 'SHA' && !demoPrefixes.has(prefix)) {
          throw new Error('Unexpected non-demo initiative reference');
        }
      }
    }
    checked++;
    if (path.startsWith(resolve(root, 'content/items') + '/')) {
      const product = /^product:\s*['"]?(.+?)['"]?\s*$/m.exec(text)?.[1];
      if (!products.has(product)) throw new Error(`Unexpected portfolio: ${relative(root, path)}`);
    }
  }
}
for (const dir of ['content', 'site/src', 'site/public', 'site/dist', 'presentations']) await walk(resolve(root, dir));
console.log(`Demo isolation verified across ${checked} source and published text files.`);
