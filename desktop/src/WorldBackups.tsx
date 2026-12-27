import {t,getLocale,ServiceMessage} from './i18n';
import React,{useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
type Json=Record<string,any>;
export function WorldBackups({item,jobs}:{item:Json;jobs:Json[]}){
 const [items,setItems]=useState<Json[]|null>(null);
 const [readError,setReadError]=useState('');
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const [jobId,setJobId]=useState('');
 const id=item.instance.instanceId;
 const job=jobs.find(j=>j.id===jobId);
 const revision=jobs.filter(j=>j.instanceId===id&&['done','error','cancelled'].includes(j.status)).map(j=>j.id).join(',');
 useEffect(()=>{
  let live=true;
  setReadError('');
  invoke<Json>('call',{action:'world-backups',payload:{id}}).then(r=>{
   if(live)setItems(r.items);
  }).catch(e=>{if(live)setReadError(String(e))});
  return ()=>{live=false};
 },[id,revision]);
 const finished=job&&['done','error','cancelled'].includes(job.status);
 const busy=pending||!!jobId&&!finished;
 const locked=busy||item.running||jobs.some(j=>['queued','running'].includes(j.status));
 const run=async(action:string,extra:Json={})=>{
  if(locked)return;
  setPending(true);setError('');setJobId('');
  try{
   const result=await invoke<Json>('call',{action,payload:{id,...extra}});
   if(!result.jobId)throw new Error(t("任务未完成"));
   setJobId(result.jobId);
  }catch(e){setError(String(e))}finally{setPending(false)}
 };
 const failure=error||(finished&&job.status!=='done'?(job.message||t("任务未完成")):'');
 return <section className="panel settings-card">
  <div className="section-heading"><h2>{t("世界备份")}</h2>
   <button className="button" disabled={locked} onClick={()=>run('world-backup')}>{t("立即备份全部世界")}</button>
  </div>
  <p>{t("应用 Mod 更新或回滚前自动备份。备份保存在本机，暂不自动清理，请留意磁盘空间。恢复会新增一个世界，保留当前进度；服务器需在世界列表手动切换。")}</p>
  {item.running&&<p>{t("请先停止游戏或服务器，再备份或恢复世界。")}</p>}
  {busy&&<p role="status"><ServiceMessage progress text={job?.message||t("正在提交任务…")}/></p>}
  {job?.status==='done'&&<p className="notice" role="status">
   {job.action==='world-backup-restore'?t("已恢复为独立世界，原世界保持不变。目录为 {0}",job.result?.folder||''):
    job.result?.items?.length?t("已备份 {0} 个世界",job.result.items.length):t("没有可备份的世界。")}
  </p>}
  {[readError,failure].map((message,i)=>message&&<div key={i} className="alert" role="alert"><ServiceMessage text={message}/></div>)}
  {!readError&&items?.length===0&&<p>{t("还没有备份。")}</p>}
  {items?.map(b=><div className="job-row" key={b.id}>
   <div><strong>{b.name} · <ServiceMessage text={b.reason}/></strong>
    <p>{new Date(b.createdAt*1000).toLocaleString(getLocale())} · {b.minecraft} · {b.folder}</p></div>
   <button className="button" disabled={locked} onClick={()=>run('world-backup-restore',{backupId:b.id})}>{t("恢复为新世界")}</button>
  </div>)}
 </section>
}
