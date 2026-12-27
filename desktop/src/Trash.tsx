import {t,getLocale,ServiceMessage} from './i18n';
import React,{useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
type Json=Record<string,any>;
type Outcome='archived'|'permanent'|'restored';
type Props={item?:Json;jobs:Json[];onComplete:(outcome:Outcome)=>void};

export function TrashPanel({item,jobs,onComplete}:Props) {
 const [entries,setEntries]=useState<Json[]|null>(null);
 const [name,setName]=useState('');
 const [permanent,setPermanent]=useState(false);
 const [job,setJob]=useState('');
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  if(item)return;
  let live=true;
  invoke<Json[]>('call',{action:'trash-list',payload:{}}).then(rows=>{
   if(live)setEntries([...rows].sort((a,b)=>b.deletedAt-a.deletedAt));
  }).catch(e=>{if(live)setError(String(e))});
  return ()=>{live=false};
 },[item]);
 useEffect(()=>{
  if(!job)return;
  const result=jobs.find(j=>j.id===job);
  if(result?.status==='done'){
   setJob('');
   onComplete(!item?'restored':permanent?'permanent':'archived');
  }else if(result?.status==='error'||result?.status==='cancelled'){
   setJob('');setPending(false);setError(result.message||t("任务未完成"));
  }
 },[jobs,job,item,permanent,onComplete]);
 const act=async(action:string,payload:Json)=>{
  if(pending)return;
  setPending(true);setError('');
  try{
   const r=await invoke<Json>('call',{action,payload});
   if(!r.jobId)throw new Error(t("任务未完成"));
   setJob(r.jobId);
  }catch(e){setPending(false);setError(String(e))}
 };
 const alert=error&&<div className="alert" role="alert"><ServiceMessage text={error}/></div>;
 if(!item)return <>
  <h2>{t("回收站")}</h2>
  <p>{t("这里保留已删除实例的全部本地数据。恢复不会自动开服或恢复邀请及服务器绑定。")}</p>
  {alert}
  {!entries&&!error&&<p role="status">{t("正在读取回收站…")}</p>}
  {entries?.length===0&&<div className="empty">{t("回收站为空")}</div>}
  <div className="version-list">{entries?.map(e=>
   <button key={e.id} disabled={pending} onClick={()=>act('instance-restore',{id:e.id})}>
    <span><strong>{e.name}</strong><small>{e.server?t("服务器"):t("游戏实例")} · Minecraft {e.minecraft} · {new Date(e.deletedAt*1000).toLocaleString(getLocale())}</small></span>
    <span>{t("恢复")}</span>
   </button>)}</div>
  {pending&&<p role="status">{t("正在恢复…")}</p>}
 </>;
 const changeMode=(next:boolean)=>{setPermanent(next);setName('');setError('')};
 return <>
  <h2>{permanent?t("永久删除"):t("移入回收站")} · {item.instance.name}</h2>
  <p>{permanent?t("将彻底删除此实例的游戏文件、存档、配置、光影和本地备份，不经过回收站，无法恢复。"):t("保留所有存档、配置和备份，可从启动器设置中的回收站恢复。移入回收站不会释放磁盘空间。")}</p>
  <p>{t("联机房间会关闭，本机绑定会解除。其他游戏和共享下载缓存不受影响。")}</p>
  {permanent&&<label>{t("输入名称确认")}<input autoFocus disabled={pending} value={name} onChange={e=>setName(e.target.value)} placeholder={item.instance.name}/></label>}
  {alert}
  <button className={permanent?'button danger full':'button primary full'}
    disabled={pending||item.running||(permanent&&name!==item.instance.name)}
    onClick={()=>act('instance-delete',{id:item.instance.instanceId,name:permanent?name:item.instance.name,permanent})}>
   {permanent?(pending?t("正在永久删除…"):t("永久删除，无法恢复")):(pending?t("正在移入回收站…"):t("移入回收站"))}
  </button>
  <button className="text-link" disabled={pending} onClick={()=>changeMode(!permanent)}>
   {permanent?t("返回安全删除"):t("改为永久删除…")}
  </button>
 </>;
}
