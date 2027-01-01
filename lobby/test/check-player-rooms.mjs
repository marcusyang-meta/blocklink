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
  const mobile=await fetch(base+'/host/native',{...opts,redirect:'manual'});
  assert.equal(mobile.status,303);
  assert.equal(new URL(mobile.headers.get('location'),base).href,base+'/login');
  assert.equal((await fetch(base+'/api/mobile-host/status',opts)).status,401);
  assert.equal((await fetch(base+'/login',opts)).status,200);
  console.log(base,'challenge, login route and anonymous rejection passed');
}
for(let i=0;i<4;i++){
  try{await verify('https://blocklink.jyang.dev');break}
  catch(e){if(i===3) throw e;await delay(5000)}
}
