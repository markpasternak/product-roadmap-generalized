// Check the dates actually shipped to the browser, after Astro bundles server code.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const html = await readFile(process.argv[2] ? resolve(process.argv[2], 'index.html') : new URL('../dist/index.html', import.meta.url), 'utf8');
// The trusted page template emits exactly one JSON script and escapes '<' in
// its payload. Read that wire format without installing a DOM implementation.
const seeds = [...html.matchAll(/<script\b[^>]*\bid=["']published-seed["'][^>]*>([\s\S]*?)<\/script>/g)];
if (seeds.length !== 1) throw new Error('The built roadmap must have exactly one published content seed.');
// Interactive pages mount from the verified snapshot. Check the history in
// those exact bytes and require the HTML to name the same application.
const seed = JSON.parse(seeds[0][1]);
const root = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist/', import.meta.url));
const release = JSON.parse(await readFile(resolve(root, 'version.json'), 'utf8'));
const { content } = release;
if (!/^[a-f0-9]{64}$/.test(content?.hash) || content.path !== `content/${content.hash}.json` ||
    !['applicationCommit', 'applicationPackage', 'profile', 'contentSchema'].every(key => release[key] && release[key] === seed.application?.[key]))
  throw new Error('Invalid published release');
const bytes = await readFile(resolve(root, content.path));
if (bytes.length !== content.size || createHash('sha256').update(bytes).digest('hex') !== content.hash)
  throw new Error('Invalid snapshot checksum');
const snapshot = JSON.parse(bytes);
if (!['internal','public'].includes(snapshot.audience) || snapshot.audience !== seed.model?.audience) throw new Error('Invalid audience');
const items = snapshot.boardItems;
if (!Array.isArray(items)) throw new Error('Invalid published item collection');
const missing = items.filter(item =>
  !item.createdAt || !item.updatedAt || !item.activityDates?.length);
if (missing.length) {
  throw new Error(`Missing published date history for ${missing.length} roadmap items: ${missing.map(item => item.id).join(', ')}. Build from the Git checkout with full history.`);
}
console.log(`Verified created, updated and activity dates for ${items.length} rendered items.`);
