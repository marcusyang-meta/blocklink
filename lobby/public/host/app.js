const $=id=>document.getElementById(id);
let busy=false,online=false,fetching=false,transmitting=false,last='',pending=null,lastStatus=null,authExpired=false;
const note=text=>$('status').textContent=text;
const endpoint='/api/mobile-host/';
function disable(){
 for(const b of $('panel').querySelectorAll('button'))if(b.id!=='retry')b.disabled=busy||!online;
 $('retry').hidden=!pending;$('retry').disabled=transmitting||!online;
}
function savePending(){
 try{if(pending)sessionStorage.setItem('blocklink-host-operation',JSON.stringify(pending));else sessionStorage.removeItem('blocklink-host-operation')}catch{}
}
try{const saved=JSON.parse(sessionStorage.getItem('blocklink-host-operation')||'null');
 if(saved&&typeof saved.id==='string'&&saved.payload&&['create','start','stop'].includes(saved.payload.op))pending=saved;
}catch{}
async function api(path,options={}){
 // Access returns an actionable 401 for an expired AJAX session when this
 // header is present. Preserve the application's POST CSRF guard as well.
 const r=await fetch(endpoint+path,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{...(options.headers||{}),'X-Requested-With':'XMLHttpRequest'}});
 if(r.status===401||r.status===403){
  authExpired=true;online=false;$('refresh').textContent='重新登录';disable();
  throw Error('登录已失效或权限不足，请重新登录。');
 }
 if(r.status===503)throw Error('手机开服尚未绑定独立主机，请完成一次服务器部署。');
 if(r.status===409)throw Error('主机离线或需要升级，请稍后刷新。');
 if(!r.ok){const error=Error('开服请求失败（'+r.status+'）。');error.invalid=r.status===400;throw error;}
 return r.json();
}
function render(data){
 lastStatus=data;online=!!(data.online&&data.hosting);
 const commands=Array.isArray(data.commands)?data.commands:[];
 const known=pending&&commands.find(c=>c.id===pending.id);
 if(known){pending=null;savePending()}
 const active=commands.find(c=>['queued','dispatched'].includes(c.status)||['queued','running'].includes(c.job?.status));
 busy=!!(active||pending||transmitting);
 const latest=commands.at(-1);
 $('task').textContent=active?'正在执行开服任务…':pending?'请求结果未确认；请重试同一个请求。':
  latest?.status==='error'||['cancelled','error'].includes(latest?.job?.status)?'上次开服任务失败：'+(latest.job?.message||latest.error||'请检查主机日志。'):
  latest?.jobId&&!latest.job?'任务已提交，最终状态未确认。':'';
 if(!online){
  note(data.online?'主机需要升级 Blocklink 服务。':'Linux 主机离线。正在自动重试…');
  $('panel').hidden=!data.hosting;disable();return;
 }
 note('');
 $('panel').hidden=false;
 const info=data.hosting;
 $('edition').options[0].disabled=!info.bedrock;
 if(!info.bedrock&&$('edition').value==='bedrock'){$('edition').value='java';edition()}
 const key=JSON.stringify([info.servers,data.hostName,online,busy]);
 if(last!==key){
  last=key;
  $('info').textContent='主机：'+(data.hostName||'Linux')+' · '+info.servers.filter(s=>s.running).length+' 个服务进程';
  $('list').replaceChildren();
  for(const row of info.servers){
   const card=document.createElement('article'),text=document.createElement('div'),label=document.createElement('strong'),desc=document.createElement('small'),button=document.createElement('button');
   label.textContent=row.name;
   const readiness=row.running?(row.readiness==='starting'?'正在启动（尚未确认）':'进程已启动（未验证外网加入）'):'已停止';
   desc.textContent=(row.edition==='bedrock'?'基岩版 · UDP ':'Java · TCP ')+row.port+' · '+readiness;
   button.textContent=row.running?'停止':'启动';
   button.onclick=()=>{
    if(busy||!online)return;
    if(row.running&&!confirm('确定停止 '+row.name+'？在线玩家将断开。'))return;
    const eula=!row.running&&row.edition==='java';
    if(eula&&!confirm('启动前请确认已阅读并同意 Minecraft EULA（minecraft.net/eula）。'))return;
    void send({op:row.running?'stop':'start',id:row.id,eula});
   };
   text.append(label,desc);card.append(text,button);$('list').append(card);
  }
 }
 disable();
}
async function refresh(){
 if(fetching||authExpired)return;fetching=true;
 try{const data=await api('status');if(!authExpired)render(data)}catch(e){online=false;note(e.message||'无法连接开服中心，请刷新页面。');disable();}
 finally{fetching=false}
}
async function send(payload,retry=false){
 if(authExpired||transmitting||!online||(!retry&&busy))return;
 if(!retry){pending={id:crypto.randomUUID(),payload};savePending()}
 if(!pending)return;
 transmitting=true;busy=true;disable();$('task').textContent='正在提交任务…';
 try{
  await api('commands',{method:'POST',headers:{'Content-Type':'application/json','X-Blocklink-Mobile':'1'},body:JSON.stringify(pending)});
  // Keep the pending request until the same id appears in host status.
  note('');
 }catch(e){if(e.invalid){pending=null;savePending();note('输入无效，请检查名称、版本和端口后重试。')}else note((e.message||'请求结果未确认。')+' 可重试同一个请求，不会创建重复任务。')}
 finally{transmitting=false;disable();void refresh()}
}
function edition(){const java=$('edition').value==='java';$('java').hidden=!java;$('port').value=java?'25565':'19132'}
$('edition').onchange=edition;
$('refresh').onclick=()=>{if(authExpired)location.reload();else void refresh()};
$('retry').onclick=()=>void send(null,true);
$('add').onclick=()=>{$('create').hidden=false;$('add').hidden=true;$('create').scrollIntoView()};
$('cancel').onclick=()=>{$('create').hidden=true;$('add').hidden=false};
$('create').onsubmit=e=>{
 e.preventDefault();if(busy||!online)return;
 void send({op:'create',edition:$('edition').value,name:$('name').value.trim(),version:$('version').value.trim(),port:Number($('port').value),eula:$('agree').checked});
 $('agree').checked=false;$('cancel').onclick();
};
// No code, private link, desktop socket, or game launcher on this page.
if(location.hash)history.replaceState(null,'',location.pathname);
void refresh();
setInterval(refresh,4500);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refresh()});
