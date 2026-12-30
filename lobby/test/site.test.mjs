import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker,{latestUpdate} from '../src/worker.js';
test('product assets are separate from invitation and private room routes',async()=>{
 const seen=[];const env={ASSETS:{fetch:async request=>{seen.push(new URL(request.url).pathname);return new Response('asset',{headers:{'Content-Type':'text/html'}})}}};
 for(const [path,target] of [['/privacy','/privacy'],['/en/privacy','/en/privacy'],['/assets/language.js','/assets/language.js'],['/assets/site.css','/assets/site.css'],['/downloads/Blocklink.exe','/downloads/Blocklink.exe']]){
  const r=await worker.fetch(new Request('https://example.test'+path),env);assert.equal(r.status,200);assert.equal(seen.at(-1),target);assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
  if(path.endsWith('.exe'))assert.match(r.headers.get('Content-Disposition'),/attachment/);
 }
 const before=seen.length;const invite=await worker.fetch(new Request('https://example.test/invite/'+'a'.repeat(32)),env);assert.match(await invite.text(),/复制邀请链接/);assert.equal(seen.length,before);
 const privateRoute=await worker.fetch(new Request('https://example.test/api/rooms',{method:'POST',body:'{}'}),env);assert.equal(privateRoute.status,401);assert.equal(seen.length,before);
});
test('updater feed is public and briefly cached without exposing other update paths',async()=>{
 const env={LOCAL_TEST:'true',ASSETS:{fetch:async()=>Response.json({version:'0.1.1',platforms:{}})}};
 const response=await worker.fetch(new Request('https://example.test/updates/latest.json'),env);
 assert.equal(response.status,200);assert.equal((await response.json()).version,'0.1.1');assert.equal(response.headers.get('Cache-Control'),'public, max-age=300');
 assert.equal((await worker.fetch(new Request('https://example.test/updates/private.key'),env)).status,404);
});
test('completed release feeds are selected automatically and incomplete releases are skipped',async()=>{
 const url='https://github.com/marcusyang-meta/blocklink/releases/download/v0.1.2-preview.1/latest.json';
 const feed={version:'0.1.2',platforms:Object.fromEntries(['windows-x86_64','darwin-aarch64','linux-x86_64'].map(p=>[p,{url:url.replace('latest.json',p),signature:'signed'}]))};
 let calls=0;const remote=async()=>{calls++;if(calls===1)return new Response('<feed><link href="https://github.com/marcusyang-meta/blocklink/releases/tag/v0.1.3-preview.1"/><link href="https://github.com/marcusyang-meta/blocklink/releases/tag/v0.1.2-preview.1"/></feed>');if(calls===2)return new Response('Not ready',{status:404});return Response.json(feed)};
 const response=await latestUpdate(new Request('https://example.test/updates/latest.json'),{},remote);assert.deepEqual(await response.json(),feed);assert.equal(calls,3);
});

test('homepage, translations and invitations work without room data',async()=>{
 for(const path of ['/','/en','/en/','/invite/'+'0'.repeat(32)]){
  const get=method=>worker.fetch(new Request('https://example.test'+path,{method}),{});
  const r=await get('GET'),html=await r.text();
  assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
  assert.match(html,/<canvas/);
  new Function(html.split('<script>')[1].split('</script>')[0]);
  if(path.startsWith('/invite'))assert.match(html,/打开 Blocklink/);
  else {
   assert.ok(html.includes('/releases/latest/download/Blocklink-Windows-x64.zip'));
   assert.ok(!html.includes('macOS-Intel'));
   assert.ok(html.includes(path==='/'?'你的世界':'Your world'));
   assert.equal((await (await get('HEAD')).text()).length,0);
  }
 }
});

test('preview and zoom link follow the same locale, explicit switch wins',async()=>{
 for(const [path,language,locale] of [['/','en-US,en;q=0.9','en'],['/','zh-TW,en;q=0.9','zh-CN'],['/?lang=zh','en-US','zh-CN'],['/en/','zh-CN','en'],['/','en;q=0.1,zh;q=0.9','zh-CN']]){
  const r=await worker.fetch(new Request('https://example.test'+path,{headers:{'Accept-Language':language}}),{});
  const html=await r.text();
  assert.ok(html.includes('<html lang="'+locale+'">'));
  assert.equal(html.split('/assets/launcher-'+locale+'.webp').length,3);
  assert.equal(r.headers.get('Vary'),'Accept-Language');
  assert.ok(html.includes(locale==='en'?'href="/?lang=zh"':'href="/en/"'));
 }
});
