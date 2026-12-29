const fs=require('node:fs'),dir='lobby/public/host/';const files=Object.fromEntries(fs.readdirSync(dir).map(n=>[n,fs.readFileSync(dir+n,'utf8')]));
const {chromium}=require(process.env.RUNNER_TEMP+'/verify/node_modules/playwright-core');
(async()=>{
 const b=await chromium.launch({channel:'chrome',args:['--no-sandbox']});
 try{for(const width of [320,390,430]){
 const p=await b.newPage({viewport:{width,height:810},isMobile:true,hasTouch:true});
 p.setDefaultTimeout(3000);p.on('pageerror',console.error);
 await p.route('https://blocklink.jyang.dev/**',r=>{const name=r.request().url().split('/').pop()||'index.html';return r.fulfill({body:files[name],contentType:name.endsWith('html')?'text/html':name.endsWith('css')?'text/css':'application/javascript'})});
 let sent=[],running=false;await p.routeWebSocket('**/api/phone/**',ws=>ws.onMessage(raw=>{let v=JSON.parse(raw);sent.push(v.op);if(v.op==="start")running=true;if(v.op==="stop")running=false;ws.send(JSON.stringify(v.op==='list'?{servers:[{id:'a',name:'测试服',port:19132,edition:'bedrock',running}],bedrock:true}:{accepted:true}))}));
 await p.goto('https://blocklink.jyang.dev/host/#'+'a'.repeat(32));
 await p.getByText('启动',{exact:true}).click();
 p.on('dialog',d=>d.accept());
 await p.getByText('停止',{exact:true}).click();await p.locator('#add').click();await p.locator('#name').fill('我的世界');
 await p.locator('#edition').selectOption('java');if(await p.locator('#port').inputValue()!=='25565')throw Error('Java port');
 await p.locator('#edition').selectOption('bedrock');if(await p.locator('#port').inputValue()!=='19132')throw Error('Bedrock port');
 await p.locator('#agree').check();await p.getByText('在主机上创建').click();
 await p.waitForTimeout(130);console.log(width,sent,await p.evaluate(()=>[location.hash,document.documentElement.scrollWidth,document.querySelector('#status').textContent]));
 if(!sent.includes('stop')||!sent.includes('start')||!sent.includes('create')||await p.evaluate(()=>location.hash||document.documentElement.scrollWidth>innerWidth))throw Error('Panel failed');await p.close();
 }}finally{await b.close()}
})()