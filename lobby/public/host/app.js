const $=id=>document.getElementById(id);
let fault=false,socket,timer,code='',busy=false,last='',watch;
const note=text=>$('status').textContent=text;
function leave(message){
 clearInterval(timer);clearTimeout(watch);
 if(socket){socket.onclose=null;socket.close();socket=null}
 code='';last='';busy=false;fault=false;
 $('pair').hidden=false;$('exit').hidden=$('panel').hidden=true;
 $('list').replaceChildren();$('create').hidden=true;$('add').hidden=false;$('agree').checked=false;
 note(message);
}
function send(data){
 if(socket?.readyState!==1)return;
 socket.send(JSON.stringify({...data,code}));
 if(data.op!=='list'){busy=true;last='';note('正在处理…');for(const b of $('panel').querySelectorAll('button'))b.disabled=true}
}
function render(data){
 clearTimeout(watch);watch=setTimeout(()=>leave('主机响应超时，请重新连接。'),18000);
 busy=!!data.busy;
 if(data.error||data.failed)fault=true;
 if(data.accepted)fault=false;
 if(fault)note('操作失败，请在电脑的「任务与下载」中查看原因。');
 else if(busy)note('主机正在处理，请稍候…');
 else if(data.servers)note('');
 if(!data.servers){send({op:'list'});return}
 $('pair').hidden=true;$('exit').hidden=$('panel').hidden=false;
 $('edition').options[0].disabled=!data.bedrock;
 if(!data.bedrock&&$('edition').value==='bedrock'){$('edition').value='java';edition()}
 const key=JSON.stringify([data.servers,busy]);if(last===key)return; last=key;
 $('info').textContent=data.servers.length?'主机已连接 · '+data.servers.filter(s=>s.running).length+' 台运行中':'主机已连接，创建你的第一个服务器。';
 $('list').replaceChildren();
 for(const row of data.servers){
  const card=document.createElement('article'),text=document.createElement('div'),label=document.createElement('strong'),info=document.createElement('small'),button=document.createElement('button');
  label.textContent=row.name;
  info.textContent=(row.edition==='bedrock'?'基岩版 · UDP ':'Java · TCP ')+row.port+(row.running?' · 运行中':' · 已停止');
  button.textContent=row.running?'停止':'启动';
  button.onclick=()=>{
   if(busy)return;
   if(row.running&&!confirm('确定停止 '+row.name+'？在线玩家将断开。'))return;
   const eula=!row.running&&row.edition==='java';
   if(eula&&!confirm('启动前请确认已阅读并同意 Minecraft EULA（minecraft.net/eula）。'))return;
   send({op:row.running?'stop':'start',id:row.id,eula});
  };
  text.append(label,info);card.append(text,button);$('list').append(card);
 }
 for(const b of $('panel').querySelectorAll('button'))b.disabled=busy;
}
async function connect(input){
 leave('正在连接…');
 code=input.trim().split('#').pop().replace(/\s/g,'').toLowerCase();
 if(!/^[0-9a-f]{32}$/.test(code)){leave('请复制完整的配对链接。');return}
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));
 const id=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
 socket=new WebSocket('wss://'+location.host+'/api/phone/'+id+'/mobile');
 socket.onopen=()=>{send({op:'list'});timer=setInterval(()=>send({op:'list'}),4500)};
 socket.onmessage=event=>render(JSON.parse(event.data));
 socket.onclose=()=>leave('未连接。请检查电脑是否在线、配对链接是否有效，或关闭另一台手机的连接。');
 watch=setTimeout(()=>leave('连接超时，请重新配对。'),18000);
}
function edition(){const java=$('edition').value==='java';$('java').hidden=!java;$('port').value=java?'25565':'19132'}
$('edition').onchange=edition;
$('connect').onsubmit=e=>{e.preventDefault();connect($('code').value);$('code').value=''};
$('exit').onclick=()=>leave('已断开，服务器仍在运行。');
$('add').onclick=()=>{$('create').hidden=false;$('add').hidden=true;$('create').scrollIntoView()};
$('cancel').onclick=()=>{$('create').hidden=true;$('add').hidden=false};
$('create').onsubmit=e=>{
 e.preventDefault();if(busy)return;
 send({op:'create',edition:$('edition').value,name:$('name').value.trim(),version:$('version').value.trim(),port:Number($('port').value),eula:$('agree').checked});
 $('agree').checked=false;$('cancel').onclick();
};
if(location.hash){const link=location.hash;history.replaceState(null,'',location.pathname);connect(link)}
