import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

function run(args) {
  const result = spawnSync(process.execPath, ['scripts/context.mjs', ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('freight outline names the server and skips the logo blob', () => {
  const out = run(['freight']);
  assert.match(out, /FreightServer/);
  assert.match(out, /abandonBatch/);
  assert.match(out, /electron\/freightBrand\.ts/);
  assert.doesNotMatch(out, /iVBORw0KGgo/);
  assert.ok(out.length < 20000, `outline is ${out.length} chars`);
});

test('search returns a short window from the phone page', () => {
  const out = run(['freight', 'upload-cancel']);
  assert.match(out, /upload-cancel/);
  assert.doesNotMatch(out, /<!doctype html>/);
  assert.doesNotMatch(out, /iVBORw0KGgo/);
  assert.ok(out.length < 8000, `search is ${out.length} chars`);
});

test('unknown area fails without dumping source', () => {
  const result = spawnSync(process.execPath, ['scripts/context.mjs', 'not-a-tool'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /unknown area/);
  assert.doesNotMatch(result.stdout, /function /);
});
