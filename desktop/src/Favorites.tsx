import React,{useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t} from './i18n';
import {RefreshCw,Server} from 'lucide-react';
type Favorite={address:string;name:string};
type Json=Record<string,any>;
const key='blocklink.favoriteServers.v1';
function saved():Favorite[]{
 try{const v=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(v)?v.filter(x=>typeof x?.address==='string'&&typeof x?.name==='string').slice(0,50):[]}catch{return []}
}
function Row({item,join,disabled,remove}:{item:Favorite;join:()=>void;disabled:boolean;remove:()=>void}){
 const [state,setState]=useState<Json|null>(null),[refresh,reload]=useState(0),[confirm,ask]=useState(false);
 useEffect(()=>{
  let live=true;setState(null);
  invoke<Json>('call',{action:'server-status',payload:{address:item.address}}).then(v=>{if(live)setState(v)}).catch(()=>{if(live)setState({failed:true})});
  return ()=>{live=false};
 },[item.address,refresh]);
 return <article className="panel discovery-entry">
  {state?.icon?<img alt="" src={state.icon}/>:<Server/>}
  <div><strong>{item.name}</strong><small>{item.address}</small>
   <p>{!state?t("正在连接"):state.failed?t("暂时查不到状态，仍可尝试加入"):state.motd}</p>
   {state&&!state.failed&&<small>{state.online??'–'}/{state.max??'–'} · {state.ms} ms · {state.name}</small>}
  </div>
  <div className="discover-buttons">
   <button className="icon-button" aria-label={t("刷新")} disabled={!state} onClick={()=>reload(n=>n+1)}><RefreshCw size={16}/></button>
   <button className="button primary" disabled={disabled} onClick={join}>{t("加入游戏")}</button>
   <button className="text-link" onClick={()=>confirm?remove():ask(true)} onBlur={()=>ask(false)}>{confirm?t("确认移除"):t("移除")}</button>
  </div>
 </article>
}
export function Favorites({disabled,join}:{disabled:boolean;join:(address:string)=>void}){
 const [list,change]=useState(saved),[name,setName]=useState(''),[address,setAddress]=useState(''),[error,setError]=useState('');
 const update=(rows:Favorite[])=>{try{localStorage.setItem(key,JSON.stringify(rows));change(rows);setError('');return true}catch{setError(t("暂时无法保存收藏"));return false}};
 return <><h2>{t("收藏的服务器")}</h2><p>{t("收藏后会自动查询在线人数。部分服务器需要微软账号。")}</p>
  <form className="discover-buttons" onSubmit={e=>{e.preventDefault();const value=address.trim();
   if(!value||/[\s/\\?#@]/.test(value)||list.length>=50){setError(t("请检查服务器地址，最多收藏 50 个。"));return}
   if(update([{name:name.trim()||value,address:value},...list.filter(x=>x.address.toLowerCase()!==value.toLowerCase())])){setName('');setAddress('')}
  }}>
   <input required aria-label={t("服务器地址")} maxLength={255} placeholder="play.example.com" value={address} onChange={e=>setAddress(e.target.value)}/>
   <input aria-label={t("备注（可选）")} placeholder={t("备注（可选）")} maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>
   <button className="button primary">{t("收藏")}</button>
  </form>
  {error&&<p role="alert">{error}</p>}
  {list.map(item=><Row key={item.address} item={item} disabled={disabled} join={()=>join(item.address)} remove={()=>update(list.filter(x=>x!==item))}/>)}
 </>
}
