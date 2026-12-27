import React,{useState,useEffect} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {ServiceMessage,t} from './i18n';
import {Select} from './Select';
type Json=Record<string,any>;
const api=(action:string,payload:Json={})=>invoke<any>('call',{action,payload});
function Contact({row,room,join,refresh}:{row:Json;room:string;join:(invite:string)=>void;refresh:()=>void}){
 const [online,status]=useState<boolean|null>(null),[busy,lock]=useState(false),[message,note]=useState(''),[removing,ask]=useState(false);
 const friend=row.id;
 useEffect(()=>{
  let live=true;let timer:number;
  const check=async()=>{
   try{const r=await api('friend-check',{friend});if(live)status(!!r.online)}
   catch{if(live)status(false)}
   if(live)timer=window.setTimeout(check,60000)
  };
  void check();return()=>{live=false;clearTimeout(timer)}
 },[friend]);
 const act=async(action:string)=>{
  lock(true);note('');
  try{await api(action,{friend,id:room});if(action==='friend-invite')note(t("邀请已送达"));refresh()}catch(e){note(String(e))}finally{lock(false)}
 };
 return <article className="panel settings-card">
  <strong>{row.name}</strong> · {online===null?t("正在连接…"):online?t("在线"):t("离线或尚未互加")}
  <div className="discover-buttons">
  {row.invite&&<><button className="button primary" onClick={()=>join(row.invite)}>{t("查看邀请")}</button><button className="button" onClick={()=>act('friend-dismiss')}>{t("忽略邀请")}</button></>}
  {room&&<button className="button" disabled={busy||!online} onClick={()=>act('friend-invite')}>{t("邀请一起玩")}</button>}
  <button className="button" disabled={busy} onClick={()=>removing?act('friend-remove'):ask(true)}>{removing?t("确认移除好友"):t("移除好友")}</button>
  {removing&&<button className="button" onClick={()=>ask(false)}>{t("取消")}</button>}</div>
  {removing&&<p>{t("移除后将不再互相显示在线状态。已发出的房间码需在服务器中单独撤销。")}</p>}
  {message&&<p role="status"><ServiceMessage text={message}/></p>}
 </article>
}
export function Friends({items,join}:{items:Json[];join:(invite:string)=>void}){
 const [list,update]=useState<Json[]>([]),[name,label]=useState(''),[code,edit]=useState(''),[mine,setMine]=useState(''),[busy,lock]=useState(false),[message,note]=useState(''),[room,choose]=useState('');
 const rooms=items.filter(x=>x.config.server&&x.running&&x.published);
 const selected=rooms.some(x=>x.instance.instanceId===room)?room:rooms[0]?.instance.instanceId||'';
 const refresh=async()=>{try{const rows=await api('friend-list');if(Array.isArray(rows))update(rows)}catch(e){note(String(e))}};
 useEffect(()=>{void refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)},[]);
 const save=async(add:boolean)=>{
  lock(true);note('');
  try{
   if(add){await api('friend-add',{name:name.trim(),code:code.trim()});label('');edit('');await refresh()}
   else{const value=(await api('friend-code')).code;setMine(value);try{await navigator.clipboard.writeText(value);note(t("好友码已复制"))}catch{note(t("选中后复制给朋友"))}}
  }catch(e){note(String(e))}finally{lock(false)}
 };
 return <><h2>{t("好友")}</h2>
 <p>{t("互相添加后才能查看在线状态和发送邀请。好友码包含连接地址，只发给信任的人。")}</p>
 <button className="button" disabled={busy} onClick={()=>save(false)}>{t("复制我的好友码")}</button>
 {mine&&<textarea readOnly value={mine} onFocus={e=>e.target.select()}/>}
 <details open={!list.length}><summary>{t("添加好友")}</summary>
 <label>{t("好友昵称")}<input maxLength={40} value={name} onChange={e=>label(e.target.value)}/></label>
 <label>{t("对方的好友码")}<textarea maxLength={8192} value={code} onChange={e=>edit(e.target.value)}/></label>
 <button className="button primary" disabled={busy||!code.trim()||!name.trim()} onClick={()=>save(true)}>{t("保存好友")}</button></details>
 {message&&<p role="status"><ServiceMessage text={message}/></p>}
 {list.length>0&&(selected?<label>{t("邀请好友加入")}<Select value={selected} onChange={e=>choose(e.target.value)}>{rooms.map(x=><option key={x.instance.instanceId} value={x.instance.instanceId}>{x.instance.name}</option>)}</Select></label>:<p>{t("发布并启动自己的服务器后，即可邀请好友。")}</p>)}
 {list.map(row=><Contact key={row.id} row={row} room={selected} refresh={refresh} join={join}/>)}</>
}
