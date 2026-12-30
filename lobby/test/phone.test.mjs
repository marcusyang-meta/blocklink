import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker,{ManagedHost,mobileHost} from '../src/worker.js';
const config={
 MOBILE_ACCESS_ISSUER:'https://test-owner.cloudflareaccess.com',
 MOBILE_ACCESS_AUDIENCE:'a'.repeat(64),MOBILE_OWNER_SUBJECT:'verified-owner',
 MOBILE_HOST_ID:'b'.repeat(32),MOBILE_HOST_OWNER_TOKEN:'c'.repeat(64)
};
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const key={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test-key',alg:'RS256',use:'sig'};
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(overrides={},signingKey=pair.privateKey){
 const now=Math.floor(Date.now()/1000);
 const head=encode({alg:'RS256',kid:key.kid}),body=encode({type:'app',iss:config.MOBILE_ACCESS_ISSUER,aud:[config.MOBILE_ACCESS_AUDIENCE],sub:config.MOBILE_OWNER_SUBJECT,exp:now+600,nbf:now-5,...overrides});
 const signed=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',signingKey,new TextEncoder().encode(head+'.'+body));
 return head+'.'+body+'.'+Buffer.from(signed).toString('base64url');
}
const remote=async url=>{
 assert.equal(url,config.MOBILE_ACCESS_ISSUER+'/cdn-cgi/access/certs');return Response.json({keys:[key]});
};
const agent='d'.repeat(64), hostId=config.MOBILE_HOST_ID, path='/api/hosts/'+hostId, domain='https://blocklink.test';
async function fixture(){
 const storageMap=new Map();
 const storage={get:async key=>storageMap.get(key),put:async(key,value)=>{
  if(typeof key==='string')storageMap.set(key,value);else for(const[k,v] of Object.entries(key))storageMap.set(k,v);
 }};
 const host=new ManagedHost({storage,blockConcurrencyWhile:async fn=>fn()},{});
 const init=await host.fetch(new Request('https://host/init',{method:'POST',body:JSON.stringify({id:hostId,name:'Fixture Linux',ownerToken:config.MOBILE_HOST_OWNER_TOKEN,agentToken:agent})}));
 assert.equal(init.status,201);
 let calls=0;
 const env={...config,HOSTS:{idFromName:id=>id,get:id=>{
  calls++;assert.equal(id,hostId);return host;
 }}};
 const poll=async(snapshot,completion)=>host.fetch(new Request('https://host'+path+'/poll',{
  method:'POST',headers:{Authorization:'Bearer '+agent},body:JSON.stringify({snapshot,completion})
 }));
 const baseSnapshot={account:{token:'not-for-mobile'},instances:[],jobs:[],hosting:{bedrock:true,servers:[]}};
 await poll(baseSnapshot);
 const valid=await token();
 const request=(suffix,assertion=valid,command=null,extra={})=>new Request(domain+'/api/mobile-host/'+suffix,{
  method:command?'POST':'GET',headers:{'Cf-Access-Jwt-Assertion':assertion,
   ...(command?{'Origin':domain,'Content-Type':'application/json','X-Blocklink-Mobile':'1'}:{}),...extra},
  ...(command?{body:JSON.stringify(command)}:{})
 });
 return {env,request,poll,baseSnapshot,host,calls:()=>calls};
}
const reqId='01234567-0123-4567-89ab-0123456789ab';
test('owner authentication rejects missing, wrongly scoped or forged Access assertion before host access',async()=>{
 const f=await fixture();const another=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 for(const assertion of ['',await token({sub:'other-owner'}),await token({aud:['wrong']}),await token({iss:'https://other.cloudflareaccess.com'}),await token({exp:1}),await token({nbf:9999999999}),await token({},another.privateKey)]){
  assert.equal((await mobileHost(f.request('status',assertion),f.env,remote)).status,401);
 }
 assert.equal(f.calls(),0);assert.equal((await mobileHost(f.request('status'),{},remote)).status,503);
 const status=await mobileHost(f.request('status'),f.env,remote);assert.equal(status.status,200);
 const result=await status.json();assert.deepEqual(result,{online:true,hostName:'Fixture Linux',hosting:{bedrock:true,servers:[]},commands:[]});
 assert.equal(JSON.stringify(result).includes('not-for-mobile'),false);
});
test('mobile gateway shares managed queue; no desktop socket, no generic RPC, idempotent retries and actual task status',async()=>{
 const f=await fixture();
 const call=command=>mobileHost(f.request('commands',undefined,command),f.env,remote);
 for(const payload of [{op:'console'},{op:'start',id:reqId,javaPath:'/bin/sh'},{op:'create',edition:'bedrock',name:'World',port:19132,eula:false}]){
  assert.equal((await call({id:reqId,payload})).status,400);
 }
 const command={id:reqId,payload:{op:'create',edition:'bedrock',name:'World',port:19132,eula:true}};
 assert.equal((await mobileHost(f.request('commands',undefined,command,{'Origin':'https://other.test'}),f.env,remote)).status,403);
 assert.equal((await mobileHost(f.request('commands',undefined,command,{'X-Blocklink-Mobile':''}),f.env,remote)).status,403);
 assert.equal((await call(command)).status,202);
 assert.equal((await call(command)).status,200);
 const dispatched=await (await f.poll(f.baseSnapshot)).json();
 assert.equal(dispatched.command.action,'hosting-control');assert.equal(dispatched.command.payload.op,'create');
 assert.equal(dispatched.command.id,reqId);
 const jobId='01234567-0123-4567-89ab-0123456789ac';
 assert.equal((await f.poll({...f.baseSnapshot,jobs:[{id:jobId,status:'running',message:'Preparing'}]},{id:reqId,ok:true,value:{jobId}})).status,200);
 const snapshot=await(await mobileHost(f.request('status'),f.env,remote)).json();
 assert.equal(snapshot.commands[0].job.status,'running');assert.equal(snapshot.commands.length,1);
 const completed=await(await f.poll({...f.baseSnapshot,jobs:[{id:jobId,status:'done',message:'Complete'}]})).json();
 assert.equal(completed.command,null);
 const result=await(await mobileHost(f.request('status'),f.env,remote)).json();assert.equal(result.commands[0].job.status,'done');
});
test('legacy mobile pairing route is retired',async()=>{
 const r=await worker.fetch(new Request(domain+'/api/phone/'+('a'.repeat(64))+'/desktop'),{});
 assert.equal(r.status,410);
});

test('mobile page drives create/start/stop directly, not pairing or game launch',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const source=await readFile(new URL('../public/host/app.js',import.meta.url),'utf8');
 const html=await readFile(new URL('../public/host/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/配对码|配对链接|id="pair"/);
 class Element{
  constructor(){this.children=[];this.value='';this.options=[{},{}];this.hidden=false;this.checked=false;this.textContent='';}
  querySelectorAll(){return []}append(...children){this.children.push(...children)}replaceChildren(){this.children=[]}scrollIntoView(){}
 }
 const elements=new Map();
 const element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 const calls=[],commands=[],serverId='bds-'+'f'.repeat(32);
 const servers=[];
 const mockFetch=async(path,options={})=>{
  calls.push({path,options});assert.equal(options.headers['X-Requested-With'],'XMLHttpRequest');assert.equal(options.redirect,'error');
  if(path==='/api/mobile-host/status')return Response.json({online:true,hostName:'Linux fixture',hosting:{bedrock:true,servers:servers.map(v=>({...v}))},commands});
  assert.equal(path,'/api/mobile-host/commands');assert.equal(options.method,'POST');assert.equal(options.credentials,'same-origin');assert.equal(options.headers['X-Blocklink-Mobile'],'1');
  const {id,payload}=JSON.parse(options.body);
  if(payload.op==='create')servers.push({id:serverId,name:payload.name,edition:payload.edition,port:payload.port,running:false});
  if(payload.op==='start')Object.assign(servers[0],{running:true,readiness:'startup_log'});
  if(payload.op==='stop')Object.assign(servers[0],{running:false,readiness:'stopped'});
  commands.push({id,status:'done',job:null});return Response.json({id,status:'queued'},{status:202});
 };
 const session=new Map();
 runInNewContext(source,{document:{getElementById:element,createElement:()=>new Element(),addEventListener(){},visibilityState:'visible'},
  fetch:mockFetch,setInterval(){},sessionStorage:{getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)},
  location:{hash:'',pathname:'/host/'},history:{replaceState(){}},crypto,confirm:()=>true});
 const flush=()=>new Promise(resolve=>setTimeout(resolve,20));
 await flush();assert.equal(element('panel').hidden,false);assert.match(element('info').textContent,/Linux fixture/);
 element('edition').value='bedrock';element('name').value='Mobile world';element('port').value='19132';element('agree').checked=true;
 element('create').onsubmit({preventDefault(){}});await flush();
 assert.equal(servers.length,1);assert.equal(element('list').children[0].children[1].textContent,'启动');
 element('list').children[0].children[1].onclick();await flush();
 assert.equal(servers[0].running,true);
 assert.match(element('list').children[0].children[0].children[1].textContent,/未验证外网加入/);
 element('list').children[0].children[1].onclick();await flush();
 assert.equal(servers[0].running,false);
 assert.deepEqual(calls.filter(x=>x.options.method==='POST').map(x=>JSON.parse(x.options.body).payload.op),['create','start','stop']);
 assert.equal(session.has('blocklink-host-operation'),false);
});

test('expired Access session requests top-level login, no automatic resubmit, preserves pending ID after same-tab reload',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const source=await readFile(new URL('../public/host/app.js',import.meta.url),'utf8');
 class Element{
  constructor(){this.children=[];this.value='';this.options=[{},{}];this.hidden=false;this.checked=false;this.textContent='';}
  querySelectorAll(){return []}append(...children){this.children.push(...children)}replaceChildren(){this.children=[]}scrollIntoView(){}
 }
 let expired=false,reloads=0;const session=new Map(),posts=[],calls=[];
 const fetch=async(path,options)=>{
  calls.push(path);assert.equal(options.headers['X-Requested-With'],'XMLHttpRequest');assert.equal(options.redirect,'error');
  if(path.endsWith('/status'))return expired?new Response('',{status:401}):Response.json({online:true,hostName:'Fixture Linux',hosting:{bedrock:true,servers:[]},commands:posts.length>1?[{id:posts[0].id,status:'done'}]:[]});
  assert.equal(options.headers['X-Blocklink-Mobile'],'1');posts.push(JSON.parse(options.body));
  if(posts.length===1){expired=true;return new Response('',{status:401})}
  return Response.json({id:posts[0].id},{status:202});
 };
 function boot(){
  const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
  let poll;runInNewContext(source,{document:{getElementById:element,createElement:()=>new Element(),addEventListener(){},visibilityState:'visible'},
   fetch,setInterval:fn=>{poll=fn},sessionStorage:{getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)},
   location:{hash:'',pathname:'/host/',reload(){reloads++}},history:{replaceState(){}},crypto,confirm:()=>true});
  return {element,poll:()=>poll()};
 }
 const flush=()=>new Promise(r=>setTimeout(r,20));let page=boot();await flush();
 const e=page.element;e('edition').value='bedrock';e('name').value='Fixture';e('port').value='19132';e('agree').checked=true;
 e('create').onsubmit({preventDefault(){}});await flush();
 assert.equal(posts.length,1);assert.match(e('status').textContent,/重新登录/);assert.equal(e('refresh').textContent,'重新登录');
 const pending=JSON.parse(session.get('blocklink-host-operation'));assert.equal(pending.id,posts[0].id);
 const before=calls.length;page.poll();await flush();assert.equal(calls.length,before);
 e('refresh').onclick();assert.equal(reloads,1);assert.equal(posts.length,1);
 expired=false;page=boot();await flush();
 assert.equal(posts.length,1);assert.equal(page.element('retry').hidden,false);
 page.element('retry').onclick();await flush();assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);
 assert.equal(session.has('blocklink-host-operation'),false);
});
