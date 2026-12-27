// Render the production frontend with fixed, non-personal sample data.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME});
try {
 for (const lang of ['en','zh-CN']) {
  const page=await browser.newPage({locale:lang,viewport:{width:1280,height:800}});
  const errors=[];
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message)});
  await page.addInitScript(locale=>{
   localStorage.setItem('blocklink.language',locale);
   const names=locale==='en'?['Pine Valley','Sky Islands','Creative Studio']:['松林山谷','浮空群岛','创意工坊'];
   const instances=names.map((name,i)=>({
    instance:{instanceId:'demo-'+i,name,minecraft:['1.21.1','1.20.1','1.21.4'][i],loader:{kind:i===2?'vanilla':'fabric',version:'0.16.10'},runtime:{memoryMiB:4096},mods:[]},
    config:{server:false},installed:true,running:false,mods:[],receipt:null,published:false
   }));
   const status={instances,jobs:[],settings:{},account:{name:'Alex',id:'demo'},store:{bytes:0},platform:'Windows / x64',serviceVersion:'0.1.4'};
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   window.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(cmd,p)=>{
    if(cmd!=='call')return null;
    if(p.action==='status')return status;
    if(p.action==='home-summary')return {items:[]};
    if(['peer-status','lobby-status'].includes(p.action))return {connections:[],rooms:[],bridges:[]};
    return [];
   }};
  },lang);
  await page.goto('http://127.0.0.1:1420/',{waitUntil:'networkidle'});
  await page.locator('.world-picker').waitFor({timeout:10000});
  await page.evaluate(()=>document.fonts.ready);
  const text=await page.locator('body').innerText();
  console.log(lang,text.slice(0,550));
  assert.ok(text.includes(lang==='en'?'Pine Valley':'松林山谷'));
  if(lang==='en')assert.doesNotMatch(text,/[\u3400-\u9fff]/);
  if(lang==='en')assert.ok(text.includes('3 games'));
  assert.deepEqual(errors,[]);
  await page.screenshot({path:'launcher-'+lang+'.png',animations:'disabled'});
  await page.close();
 }
}finally{await browser.close()}
