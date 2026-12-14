import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('history checks the snapshot paired with one small application seed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'roadmap-history-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'content'));
  const script = new URL('./check-item-history.mjs', import.meta.url);
  const application = { applicationCommit: 'a'.repeat(40), applicationPackage: 'b'.repeat(64), profile: 'c'.repeat(64), contentSchema: 1 };
  const seed = (audience) => `<script type="application/json" id="published-seed">${JSON.stringify({ model: { audience }, application })}</script>`;
  const item = { id: 'A', createdAt: '2026-01-01', updatedAt: '2026-01-02', activityDates: ['2026-01-02'] };
  const run = () => execFileSync(process.execPath, [script.pathname, root], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  async function publish(items) {
    const bytes = Buffer.from(JSON.stringify({ boardItems: items, audience: 'internal' }));
    const hash = createHash('sha256').update(bytes).digest('hex');
    const content = { hash, size: bytes.length, path: `content/${hash}.json` };
    await writeFile(join(root,content.path),bytes);
    await writeFile(join(root,'version.json'),JSON.stringify({...application,content}));
    return join(root,content.path);
  }
  const html = seed('internal');
  await writeFile(join(root, 'index.html'), html);
  const path = await publish([item]);
  assert.match(run(), /1 rendered items/);
  await writeFile(path, '{}');
  assert.throws(run, /checksum/);
  await publish([{...item,createdAt:null}]);
  assert.throws(run, /Missing published date/);
  await publish([item]);
  for (const bad of ['', html+html, seed('public'), html.replace(application.profile,'bad')]) {
    await writeFile(join(root, 'index.html'), bad);
    assert.throws(run);
  }
});
