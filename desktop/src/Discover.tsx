import React,{useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t,ServiceMessage} from './i18n';
import {Select} from './Select';
import {Shaders} from './Shaders';
import {Search,Download,Box} from 'lucide-react';
type Json=Record<string,any>;
const api=(action:string,payload:Json)=>invoke<Json>('call',{action,payload});
export function Discover({item,jobs,refresh,browse}:{item:Json;jobs:Json[];refresh:()=>Promise<void>;browse:()=>void}){
 const id=item.instance.instanceId;
 const [kind,setKind]=useState('shader'),[q,setQ]=useState(''),[term,setTerm]=useState(''),[offset,page]=useState(0);
 const [error,fail]=useState(''),[result,setResult]=useState<Json|null>(null),[worlds,setWorlds]=useState<Json[]>([]),[folder,choose]=useState('');
 const [job,setJob]=useState(''),[busy,lock]=useState(false),[attempt,retry]=useState(0);
 const task=jobs.find(j=>j.id===job);
 const working=busy||!!job&&(!task||['queued','running'].includes(task.status));
 const blocked=kind==='shader'&&!['fabric','quilt','neoforge'].includes(item.instance.loader.kind);
 useEffect(()=>{
  if(kind==='local'||blocked)return;
  let live=true;fail('');setResult(null);
  if(kind==='datapack') {
   setWorlds([]);choose('');
   api('world-list',{id}).then(r=>{if(live){const ws=r.worlds.filter((w:Json)=>w.minecraft===item.instance.minecraft);setWorlds(ws);choose(ws.length===1?ws[0].folder:'')}}).catch(e=>{if(live)fail(String(e))});
  }
  api('gallery-search',{id,kind,query:term,offset}).then(r=>{if(live)setResult(r)}).catch(e=>{if(live)fail(String(e))});
  return ()=>{live=false};
 },[id,kind,term,offset,attempt,blocked]);
 const [packs,setPacks]=useState<Json[]>([]);
 useEffect(()=>{
  let live=true;setPacks([]);
  if(kind!=='resourcepack'&&(kind!=='datapack'||!folder))return;
  api('gallery-list',{id,folder,kind}).then(r=>{if(live)setPacks(r?.packs||[])}).catch(e=>{if(live)fail(String(e))});
  return ()=>{live=false}
 },[id,kind,folder,task?.status,attempt]);
 const toggle=async(pack:Json)=>{
  lock(true);fail('');setJob('');
  try{const r=await api('gallery-toggle',{id,kind,folder,file:pack.file,restore:pack.disabled});setJob(r.jobId);await refresh()}
  catch(e){fail(String(e))}finally{lock(false)}
 };
 const install=async(project:string)=>{
  lock(true);fail('');setJob('');
  try{const r=await api('gallery-install',{id,kind,folder,project});setJob(r.jobId);await refresh()}
  catch(e){fail(String(e))}finally{lock(false)}
 };
 return <>
  <div className="discover-buttons">
   {item.instance.loader.kind!=='vanilla'&&<button className="button" onClick={browse}>{t("模组")}</button>}
   {[['shader',t("光影")],['resourcepack',t("资源包")],['datapack',t("数据包")],['local',t("我的光影")]].map(([k,title])=>
    <button className={'button '+(k===kind?'primary':'')} key={k} aria-pressed={kind===k} disabled={working} onClick={()=>{setKind(k);page(0);setTerm('');setQ('');fail('');setJob('')}}>{title}</button>)}
  </div>
  {kind==='local'?<Shaders item={item} jobs={jobs} onRefresh={refresh}/>:blocked?
   <p className="notice">{t("这个游戏暂时不能自动安装光影。可以新建支持 Fabric 的游戏，或试试资源包。")}</p>:<>
   <form className="discover-buttons" onSubmit={e=>{e.preventDefault();setTerm(q.trim());page(0);retry(n=>n+1)}}>
    <input aria-label={t("搜索内容")} placeholder={t("搜索内容")} value={q} onChange={e=>setQ(e.target.value)}/>
    <button className="button"><Search size={16}/>{t("搜索")}</button>
   </form>
   {kind==='datapack'&&<div className="panel settings-card">{worlds.length?<label>{t("安装到哪个世界？")}
    <Select disabled={working} value={folder} onChange={e=>choose(e.target.value)}><option value="">{t("选择世界")}</option>
     {worlds.map(w=><option value={w.folder} key={w.folder}>{w.name} · {w.folder}</option>)}</Select></label>:<p>{t("请先在这个版本下创建一个世界。")}</p>}</div>}
   <p>{item.running?t("请先退出游戏再安装。"):kind==='datapack'?t("安装前会自动备份存档。"):kind==='shader'?t("安装后自动启用。需要时会一起安装 Iris 和依赖。"):t("安装后请在游戏的资源包设置中启用。")}</p>
   {packs.length>0&&<details className="panel settings-card"><summary>{t("已下载")} · {packs.length}</summary>
    {packs.map(pack=><div key={pack.file+String(pack.disabled)} className="discover-buttons"><span>{pack.file}</span>
     <button disabled={working||item.running} className="button" onClick={()=>toggle(pack)}>{pack.disabled?t("恢复使用"):t("暂时停用")}</button></div>)}</details>}
   {working&&<p role="status"><ServiceMessage text={task?.message||t("正在提交任务…")} progress/></p>}
   {(error||task?.status==='error')&&<div role="alert" className="alert"><ServiceMessage text={error||task?.message}/><button className="button" onClick={()=>{retry(n=>n+1);setJob('')}}>{t("重试")}</button></div>}
   {task?.status==='done'&&<p role="status" className="notice">{task.action==='gallery-toggle'?t("已调整"):t("已安装")} · {task.result?.file}</p>}
   {!result&&!error&&<p>{t("正在查找…")}</p>}
   {result?.hits?.length===0&&<p>{t("暂时没有匹配的内容，换个关键词试试。")}</p>}
   {result?.hits?.map((h:Json)=><article key={h.project_id} className="discovery-entry panel">
    {h.icon_url?<img loading="lazy" referrerPolicy="no-referrer" src={h.icon_url} alt=""/>:<Box/>}
    <div><strong>{h.title}</strong><p>{h.description}</p><small>{h.author} · Modrinth</small></div>
    <button className="button" disabled={working||item.running||(kind==='datapack'&&!folder)} onClick={()=>install(h.project_id)}><Download size={15}/>{kind==='shader'?t("安装并启用"):t("安装")}</button>
   </article>)}
   {result&&result.total_hits>12&&<div className="discover-buttons"><button className="button" disabled={!offset} onClick={()=>page(offset-12)}>{t("上一页")}</button>
    <button className="button" disabled={offset+12>=result.total_hits} onClick={()=>page(offset+12)}>{t("下一页")}</button></div>}
  </>}
 </>
}
