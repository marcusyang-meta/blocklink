import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../src/worker.js';
import { verifyPreviews } from './check-previews.mjs';

function serve(swap) {
  const ASSETS = { fetch: async request => {
    const path = new URL(request.url).pathname;
    const file = swap ? path.replace('launcher-en.', 'launcher-zh-CN.') : path;
    return new Response(await readFile(new URL('../public' + file, import.meta.url)), {
      headers: { 'Content-Type': 'image/webp' }
    });
  }};
  return (url, options) => worker.fetch(new Request(url, options), { ASSETS });
}

test('both preview routes serve the committed images', async () => {
  await verifyPreviews(serve(false));
});
test('rejects a Chinese image served at the English URL', async () => {
  await assert.rejects(verifyPreviews(serve(true)), /does not match this release/);
});
