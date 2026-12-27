import React,{useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t,ServiceMessage} from './i18n';
type Json=Record<string,any>;
const amount=(n:number)=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':(n/1048576).toFixed(1)+' MB';
export function Storage({jobs}:{jobs:Json[]}){
 const [data,setData]=useState<Json|null>(null),[error,fail]=useState(''),[confirm,ask]=useState(false),[id,track]=useState(''),[waiting,wait]=useState(false);
 const job=jobs.find(j=>j.id===id);
 useEffect(()=>{let live=true;invoke<Json>('call',{action:'disk-usage',payload:{}}).then(v=>{if(live)setData(v)}).catch(e=>{if(live)fail(String(e))});return()=>{live=false}},[job?.status==='done']);
 const clean=async()=>{
  if(!confirm){ask(true);return}
  wait(true);fail('');ask(false);
  try{const r=await invoke<Json>('call',{action:'clear-downloads',payload:{confirmed:true}});track(r.jobId)}catch(e){fail(String(e))}finally{wait(false)}
 };
 return <section className="panel settings-card"><h2>{t("磁盘使用情况")}</h2>
 {error&&<p role="alert"><ServiceMessage text={error}/></p>}
 {!data&&!error&&<p>{t("正在计算…")}</p>}
 {data&&<>
 <p>{t("运行文件")} · {amount(data.runtime)}　{t("回收站")} · {amount(data.trash)}</p>
 {data.rows.map((r:Json)=><div key={r.id} className="job-row"><strong>{r.name}</strong><span>{amount(r.game)} · {t("世界备份")} {amount(r.backups)}</span></div>)}
 <p>{t("不含共享模组。只清理可以重新下载的整合包缓存，保留游戏和存档。")}</p>
 <button className="button" disabled={!data.cache||waiting||!!id&&!['done','error'].includes(job?.status)} onClick={clean}>{confirm?t("确认清理"):t("清理下载缓存")} · {amount(data.cache)}</button>
 {confirm&&<button className="text-link" onClick={()=>ask(false)}>{t("取消")}</button>}
 {job?.status==='done'&&<p role="status">{t("已释放 {0}",amount(job.result.bytes))}</p>}
 {job?.status==='error'&&<p role="alert"><ServiceMessage text={job.message}/></p>}</>}
 </section>
}
