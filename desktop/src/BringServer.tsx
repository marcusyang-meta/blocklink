import React,{useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t,ServiceMessage} from './i18n';
import {Select} from './Select';
type Json=Record<string,any>;
const api=(action:string,payload:Json={})=>invoke<Json>('call',{action,payload});
export function BringServer({hostId,connection,confirmed,clear}:{hostId:string;connection:Json;confirmed:boolean;clear:()=>void}){
 const [local,setLocal]=useState(false),[form,set]=useState<Json>({name:'Minecraft',gamePort:25602,loader:'vanilla',loaderVersion:'',minecraft:'1.21.1',snapshot:''});
 const [preview,show]=useState<Json|null>(null),[trusted,trust]=useState(false),[busy,lock]=useState(false),[message,note]=useState('');
 const change=(fields:Json)=>{show(null);trust(false);note('');set({...form,...fields})};
 const pick=async()=>{
  try{
   const path=await invoke<string|null>('pick_world');
   if(!path)return;
   const list=await api('world-scan',{path});
   if(list.worlds?.length!==1||!list.worlds[0].minecraft)throw Error(t("请选择一个包含存档的世界文件夹。"));
   const world=list.worlds[0];change({localWorld:world.path,name:world.name,minecraft:world.minecraft,loader:'vanilla'})
  }catch(e){note(String(e))}
 };
 const submit=async()=>{
  lock(true);note('');
  try{
   const action=preview?'crafty-copy':'crafty-preview';
   const result=await api(action,{...connection,...form,hostId,localWorld:local?form.localWorld:undefined,digest:preview?.digest,trusted});
   const until=Date.now()+1800000;
   while(Date.now()<until){
    const task=(await api('status')).jobs.find((j:Json)=>j.id===result.jobId);
    if(task?.status==='error')throw Error(task.message);
    if(task?.status==='done'){
     if(preview){clear();show(null);note(t("已创建独立服务器。请在服务器列表中核对后再启动。"))}
     else{show(task.result);note('')}
     return
    }
    if(task)note(task.message);
    await new Promise(resolve=>setTimeout(resolve,1200))
   }
   throw Error(t("请到任务与下载查看进度，避免重复提交。"))
  }catch(e){note(String(e));show(null);trust(false)}finally{lock(false)}
 };
 const ready=confirmed&&connection.fingerprint&&(connection.password||connection.privateKey);
 return <fieldset disabled={busy} style={{border:0,padding:0}}>
 <h3>{t("带来已有世界")}</h3>
 <p>{t("只在已连接的 Docker 主机上创建副本。不会启动新服或替换原服。")}</p>
 <div className="discover-buttons">{[t("服务器上的 Crafty 备份"),t("这台电脑的原版世界")].map((title,i)=><button className="button" type="button" key={title} aria-pressed={local===!!i} onClick={()=>{setLocal(!!i);change({loader:'vanilla',localWorld:'',snapshot:''})}}>{title}</button>)}</div>
 {local?<><button type="button" className="button" onClick={pick}>{t("选择世界文件夹")}</button><p>{form.localWorld}</p></>:<label>{t("服务器上的备份文件夹")}<input value={form.snapshot} placeholder="/srv/backups/Minecraft" onChange={e=>change({snapshot:e.target.value})}/></label>}
 <div className="form-grid"><label>{t("新服务器名称")}<input maxLength={80} value={form.name} onChange={e=>change({name:e.target.value})}/></label>
 <label>{t("游戏端口")}<input type="number" min={1024} max={65535} value={form.gamePort} onChange={e=>change({gamePort:Number(e.target.value)})}/></label>
 <label>{t("游戏版本")}<input readOnly={local} value={form.minecraft} onChange={e=>change({minecraft:e.target.value})}/></label>
 {!local&&<label>{t("模组支持")}<Select value={form.loader} onChange={e=>change({loader:e.target.value})}><option value="vanilla">{t("原版")}</option>{['fabric','forge','neoforge','quilt'].map(k=><option key={k} value={k}>{k}</option>)}</Select></label>}
 {form.loader!=='vanilla'&&<label>{t("模组支持版本")}<input value={form.loaderVersion} onChange={e=>change({loaderVersion:e.target.value})}/></label>}</div>
 {preview&&<><p>{preview.world} · {preview.files} {t("个文件")} · {Math.ceil(preview.bytes/1048576)} MB · {preview.mods} {t("个模组")}</p>
 {preview.skipped>0&&<p>{t("跳过了 {0} 项无关或不支持的内容",preview.skipped)}</p>}
 <label className="checkbox"><input type="checkbox" checked={trusted} onChange={e=>trust(e.target.checked)}/>{t("我信任这份备份，已关闭原游戏并核对版本。")}</label></>}
 <button type="button" className="button primary" disabled={busy||!ready||!form.name.trim()||!(local?form.localWorld:form.snapshot)||!!preview&&!trusted||form.loader!=='vanilla'&&!form.loaderVersion} onClick={submit}>{preview?t("复制为新服务器"):t("先检查备份")}</button>
 {message&&<p role="status"><ServiceMessage text={message}/></p>}
 </fieldset>
}
