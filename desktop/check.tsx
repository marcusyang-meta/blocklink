import React from 'react';
import {createRoot} from 'react-dom/client';
import {LobbySettings,LobbyRoom} from './src/Lobby';
const root=createRoot(document.getElementById('root'));
let mode='direct', directCount=0;
window.__TAURI_INTERNALS__={invoke:async(_,args)=>{
 if(args.action==='lobby-create')return {jobId:'test'};
 if(args.action==='status')return {jobs:[{id:'test',status:'done',result:mode==='direct'?{useDirect:true}:{invitation:'https://lobby.example/invite/example'}}]};
 if(args.action==='peer-invite'){directCount++;return {invitation:'blocklink-peer:example'}}
 throw Error('unexpected request');
}};
const wait=async fn=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,40))}throw Error('Timeout '+document.body.innerText)}
async function run(){
 for(const item of ['direct','lobby']){
  mode=item;
  root.render(<div key={item}><LobbySettings url="https://lobby.example/" onSaved={()=>{}}/><LobbyRoom id="test" configured onRefresh={()=>{}}/></div>);
  await wait(()=>document.querySelector('details:not([open])'));
  if(document.querySelector('input[type=password]'))throw Error('Unexpected password prompt');
  document.querySelector('summary').click();
  document.querySelector('details button').click();
  await wait(()=>document.querySelector('textarea')?.value===(item==='direct'?'blocklink-peer:example':'https://lobby.example/invite/example'));
  if(directCount!==1)throw Error('unexpected fallback');
  console.log('Passed '+item);
 }
 document.body.insertAdjacentHTML('beforeend','<div id="passed">OK</div>');
}
run().catch(e=>console.error(e.message));