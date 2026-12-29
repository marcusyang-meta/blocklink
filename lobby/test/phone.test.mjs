import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
test('phone channel isolates pairs and permits a single controller',async()=>{
 const mf=new Miniflare({modules:true,script:await readFile(new URL('../src/worker.js',import.meta.url),'utf8'),compatibilityDate:'2026-07-01',durableObjects:{ROOMS:{className:'Room',useSQLite:true}}});
 const sockets=[];
 const code='b'.repeat(32),id=createHash('sha256').update(code).digest('hex');
 const call=(role,ch=id,origin='https://lobby')=>mf.dispatchFetch('https://lobby/api/phone/'+ch+'/'+role,{headers:{Upgrade:'websocket',Origin:origin,...(role==='desktop'?{Authorization:'Bearer '+code}:{})}});
 const connect=async role=>{const r=await call(role);assert.equal(r.status,101);r.webSocket.accept();sockets.push(r.webSocket);return r.webSocket};
 const pass=async(a,b,text)=>{
  const received=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('timeout')),3000);b.addEventListener('message',ev=>{clearTimeout(timer);resolve(ev.data)},{once:true})});
  a.send(text);assert.equal(await received,text);
 };
 try{
  assert.equal((await call('mobile')).status,409);
  assert.equal((await call('desktop','a'.repeat(64))).status,403);
  const host=await connect('desktop');
  assert.equal((await call('mobile','c'.repeat(64))).status,409);
  assert.equal((await call('mobile',id,'https://other.example')).status,403);
  const phone=await connect('mobile');
  assert.equal((await call('mobile')).status,409);
  await pass(phone,host,'list');
  await pass(host,phone,'servers');
 }finally{for(const ws of sockets)ws.close();await mf.dispose()}
});