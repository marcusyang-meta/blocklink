import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
async function verify(base) {
  const opts={redirect:'error',signal:AbortSignal.timeout(12000)};
  const health=await fetch(base+'/health',opts);
  console.log(base,'health',health.status);
  const data=await health.json();
  assert.equal(data.service,'blocklink-lobby');
  assert.equal(data.turnConfigured,true);
  const post=path=>fetch(base+path,{...opts,method:'POST',body:'{}',headers:{'content-type':'application/json'}});
  const challenge=await post('/api/rooms/challenge');
  assert.equal(challenge.status,200);
  assert.match((await challenge.json()).challenge,/^[a-f0-9]{20}$/);
  assert.equal((await post('/api/rooms')).status,401);
  console.log(base,'challenge and anonymous rejection passed');
}
for(let i=0;i<4;i++){
  try{await verify('https://blocklink.jyang.dev');break}
  catch(e){if(i===3) throw e;await delay(5000)}
}
