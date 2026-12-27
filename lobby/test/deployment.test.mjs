import test from 'node:test';
import assert from 'node:assert/strict';
import { verify } from './check-production.mjs';
import worker from '../src/worker.js';

test('deployment check accepts the current worker and rejects obsolete or unconfigured services', async () => {
  const read = (url, options) => worker.fetch(new Request(url,options),{TURN_KEY_ID:'test',TURN_KEY_API_TOKEN:'test'});
  await verify(read);
  await assert.rejects(verify(async () => new Response('',{status:403})), /HTTP 403/);
  await assert.rejects(verify(async () => Response.json({service:'blocklink-lobby',turnConfigured:false})), /relay configuration/);
  await assert.rejects(verify((url,opts) => url.endsWith('/health') ? read(url,opts) : new Response('<button id="copy">Copy</button>')), /Missing invite control/);
});
