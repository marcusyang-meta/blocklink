import React,{useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t,ServiceMessage} from './i18n';
import {Select} from './Select';
type Json=Record<string,any>;
export function DownloadSettings({value={},refresh}:{value?:Json;refresh:()=>Promise<void>}){
 const [mirror,enable]=useState(!!value.mirror),[speed,limit]=useState<number>(value.speed||0),[proxy,set]=useState<string>(value.proxy||''),[busy,lock]=useState(false),[message,note]=useState('');
 const save=async()=>{lock(true);note('');try{
  await invoke('call',{action:'download-options',payload:{speed,mirror,proxy:proxy.trim()}});
  await refresh();note(t("下载设置已保存"))
 }catch(e){note(String(e))}finally{lock(false)}};
 return <details className="advanced-settings panel settings-card"><summary>{t("下载偏好")}</summary>
 <label>{t("下载速度上限")}<Select value={speed} onChange={e=>limit(Number(e.target.value))}>
 {[0,2,5,10,20,50].map(n=><option key={n} value={n}>{n?n+' MB/s':t("不限速")}</option>)}</Select></label>
 <label className="checkbox"><input type="checkbox" checked={mirror} onChange={e=>enable(e.target.checked)}/>{t("优先使用国内镜像下载游戏资源")}</label>
 <p>{t("仅向 BMCLAPI 请求有校验信息的游戏资源，失败时自动改用官方来源。")}</p>
 <label>{t("本机下载代理（可留空）")}<input placeholder="http://127.0.0.1:7890" autoComplete="off" value={proxy} onChange={e=>set(e.target.value)}/></label>
 <p>{t("代理仅用于部分游戏下载，不会改变登录或联机设置。")}</p>
 <button className="button" disabled={busy} onClick={save}>{t("保存下载设置")}</button>{message&&<p role="status"><ServiceMessage text={message}/></p>}
 </details>
}
