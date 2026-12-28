// Smoke test for what npm users actually get: pack both packages, install them into an empty
// project and use them from there. Jest runs the TypeScript sources, so it cannot catch problems
// that only exist in the built output, such as an import the post-build step did not rewrite (#3).
// Build first: npm run build:all
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'test', 'fixtures', 'System.evtx');
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-evtx-smoke-'));
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

const consumer = `
import assert from 'node:assert/strict';
import { evtx, EvtxFile } from '@ts-evtx/core';

const file = process.argv[2];

const stats = await evtx(file).stats();
assert.equal(stats.recordCount, 1247);
assert.equal((await EvtxFile.readStats(file)).chunkCount, 10);

const [plain] = await evtx(file).last(1).toArray();
assert.equal(typeof plain.eventId, 'number');

// Loads @ts-evtx/messages and its packaged catalog
const events = await evtx(file).withMessages().last(50).toArray();
assert.equal(events.length, 50);
assert.ok(events.some((e) => e.messageResolution?.final?.message), 'no message was resolved');
`;

try {
  for (const dir of [root, path.join(root, 'packages', 'ts-evtx-messages')]) {
    assert.ok(fs.existsSync(path.join(dir, 'dist')), `${dir} is not built: run "npm run build:all" first`);
    run('npm', ['pack', '--silent', '--pack-destination', project], dir);
  }
  const tarballs = fs.readdirSync(project).filter((f) => f.endsWith('.tgz')).map((f) => `./${f}`);
  assert.equal(tarballs.length, 2);

  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  fs.writeFileSync(path.join(project, 'consumer.mjs'), consumer);
  run('npm', ['install', '--silent', '--no-audit', '--no-fund', ...tarballs], project);
  run(process.execPath, ['consumer.mjs', fixture], project);
  console.log('Packed packages work.');
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}
