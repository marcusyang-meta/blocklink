import React,{useState,useEffect} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t,ServiceMessage} from './i18n';
import {Select} from './Select';
type Row={id:string,edition:string,name:string,port:number,running:boolean};
type Pair={online:boolean,code:string,error:boolean};
const api=<T,>(action:string,payload:object={})=>invoke<T>('call',{action,payload});
export function Hosting(){
 const [rows,list]=useState<Row[]>([]),[can,support]=useState(false),[phone,pair]=useState<Pair>(),[msg,note]=useState(''),[busy,lock]=useState(false);
 const [name,label]=useState(''),[kind,edition]=useState('java'),[port,setPort]=useState('25565'),[agree,accept]=useState(false),[version,setVersion]=useState('1.21.1');
 useEffect(()=>{
  let active=true;
  async function refresh(){
   try{
    const [data,link]=await Promise.all([api<{servers:Row[],bedrock:boolean}>('hosting',{op:'list'}),api<Pair>('phone-status')]);
    if(active){list(data.servers);support(data.bedrock);pair(link)}
   }catch(e){if(active)note(String(e))}
  }
  void refresh();const id=setInterval(refresh,3000);return()=>{active=false;clearInterval(id)};
 },[]);
 async function run(payload:object){
  lock(true);note('');
  try{
   const r=await api<{jobId?:string}>('hosting',payload);
   note(r.jobId?t("任务已提交，请在任务与下载查看进度。"):t("正在停止服务器…"));
  }catch(e){note(String(e))}finally{lock(false)}
 }
 const link='https://blocklink.jyang.dev/host/#'+phone?.code;
 return <div style={{overflowY:'auto',padding:'18px 24px 80px',height:'100%'}}>
 <h2>{t("开服中心")}</h2>
 {navigator.userAgent.includes('Windows')&&<button className="button" onClick={()=>invoke('open_link',{url:'minecraft://openServersTab'}).catch(()=>note(t("请先安装 Minecraft for Windows")))}>{t("打开基岩版服务器列表")}</button>}
 <section className="panel settings-card">
 <h3>{t("手机开服")}</h3>
 <p>{t("手机可创建、启动和停止这台电脑上的服务器。配对有效期为 12 小时。只把链接发给自己。")}</p>
 <button className="button" onClick={async()=>{try{pair(await api<Pair>(phone?.code?'phone-disable':'phone-enable'));note('')}catch(e){note(String(e))}}}>{phone?.code?t("断开手机"):t("连接手机")}</button>
 {phone?.code&&(phone.online?<button className="button primary" onClick={async()=>{try{await navigator.clipboard.writeText(link);note(t("配对链接已复制，请在手机浏览器中打开。"))}catch{note(t("复制失败，请手动复制链接。"))}}}>{t("复制配对链接")}</button>:<p>{phone.error?t("配对服务不可用，请稍后重试。"):t("正在连接…")}</p>)}
 {phone?.online&&<details><summary>{t("显示配对链接")}</summary><input readOnly value={link} onFocus={e=>e.target.select()}/></details>}
 </section>
 <p role="status"><ServiceMessage text={msg}/></p>
 {rows.map(row=><div className="panel settings-card" key={row.id} style={{marginBottom:10,display:'flex',alignItems:'center',gap:16}}>
 <strong style={{flex:1}}>{row.name}</strong><span>{row.edition==='bedrock'?'Bedrock · UDP':'Java · TCP'} {row.port}</span>
 <button disabled={busy} className="button" onClick={()=>{
  if(row.running&&!window.confirm(t("停止服务器会断开在线玩家，确定停止？")))return;
  const eula=!row.running&&row.edition==='java';
  if(eula&&!window.confirm(t("请确认你已阅读并同意 Minecraft EULA。")))return;
  void run({op:row.running?'stop':'start',id:row.id,eula});
 }}>{row.running?t("停止服务器"):t("启动服务器")}</button></div>)}
 <form className="panel settings-card" onSubmit={e=>{e.preventDefault();void run({op:'create',name,edition:kind,version,port:Number(port),eula:agree});accept(false)}}>
 <h3>{t("新建服务器")}</h3>
 <div className="form-grid">
 <label>{t("版本")}<Select value={kind} onChange={e=>{edition(e.target.value);setPort(e.target.value==='java'?'25565':'19132')}}><option value="java">Java</option><option disabled={!can} value="bedrock">Bedrock</option></Select></label>
 <label>{t("名称")}<input required maxLength={40} value={name} onChange={e=>label(e.target.value)}/></label>
 {kind==='java'&&<label>{t("游戏版本")}<input required value={version} onChange={e=>setVersion(e.target.value)}/></label>}
 <label>{kind==='java'?'TCP':'UDP'}<input type="number" min={1024} max={65534} required value={port} onChange={e=>setPort(e.target.value)}/></label></div>
 <p>{!can?t("基岩版开服需要 Windows x64 或 Ubuntu x64。"):kind==='bedrock'?t("自动下载官方稳定版。朋友使用主机地址和 UDP 端口加入，外网连接需要主机网络支持。"):t("这里创建原版服务器。需要模组时，请在联机大厅新建。")}</p>
 <label><input type="checkbox" required checked={agree} onChange={e=>accept(e.target.checked)}/>{t("我已阅读并同意 Minecraft EULA")}</label>
 <button type="button" className="button" onClick={()=>invoke('open_link',{url:'https://www.minecraft.net/eula'}).catch(e=>note(String(e)))}>{t("阅读 Minecraft EULA")}</button>
 <button disabled={!agree||busy} className="button primary">{t("创建服务器")}</button>
 </form></div>
}
