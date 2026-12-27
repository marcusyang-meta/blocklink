import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyPreviews(read = fetch) {
  const get = async (path, language) => {
    const response = await read('https://blocklink.jyang.dev' + path, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Accept-Language': language, 'Cache-Control': 'no-cache' }
    });
    assert.equal(response.status, 200, path + ' HTTP ' + response.status);
    return response;
  };
  for (const [path, lang, preference] of [['/en/', 'en', 'zh-CN'], ['/?lang=zh', 'zh-CN', 'en']]) {
    const page = await (await get(path, preference)).text();
    const asset = '/assets/launcher-' + lang + '.webp';
    assert.ok(page.includes('<html lang="' + lang + '"'), path + ' language');
    for (const attr of ['href', 'src']) {
      assert.ok(page.includes(attr + '="' + asset + '"'), path + ' missing ' + attr + ' for ' + asset);
    }
    const response = await get(asset, lang);
    assert.match(response.headers.get('content-type') || '', /^image\/webp\b/i);
    const expected = await readFile(new URL('../public' + asset, import.meta.url));
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(expected), asset + ' does not match this release');
  }
}

if (process.argv.includes('--live')) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await verifyPreviews();
      console.log('Verified English and Chinese screenshots and zoom links');
      break;
    } catch (error) {
      if (attempt === 5) throw error;
      await delay(6000);
    }
  }
}
