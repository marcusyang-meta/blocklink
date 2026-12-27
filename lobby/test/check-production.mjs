// Read-only check. Never create a room or send a real invitation.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export async function verify(read = fetch) {
  const get = async path => {
    const response = await read('https://blocklink.jyang.dev' + path, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: {'Cache-Control':'no-cache', 'User-Agent':'Blocklink-Deployment-Check/1.0'}
    });
    if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
    return response;
  };
  const health = await (await get('/health')).json();
  assert.equal(health.service, 'blocklink-lobby');
  assert.equal(health.turnConfigured, true, 'Missing relay configuration');
  const html = await (await get('/invite/' + '0'.repeat(32))).text();
  for (const id of ['launch','save','copy']) {
    if (!html.includes('id="' + id + '"')) throw new Error('Missing invite control: ' + id);
  }
  if (!html.includes('blocklink://')) throw new Error('Missing desktop invitation');
}

if (process.argv.includes('--live')) {
  for (let i=0; i<5; i++) {
    try {
      await verify();
      console.log('Verified public lobby, TURN configuration and desktop invitation page');
      break;
    } catch (e) {
      if (i === 4) throw e;
      await delay(6000);
    }
  }
}
