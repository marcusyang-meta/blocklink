import React,{useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t} from './i18n';
export function cleanReport(text:string){
 return text.split(/\r?\n/).filter(line=>/\b(error|warn|fatal|exception|failed|crash|requires|missing|caused by|at [\w.$]+\()|错误|失败|异常/i.test(line))
  .filter(line=>!/(?:token|secret|session|password|authorization|credential|cookie|invite|login|username|uuid|chat|聊天|密码|密钥|登录|玩家|邀请)/i.test(line))
  .map(line=>line.replace(/(?:https?|wss?):\/\/\S+/gi,'[url]')
    .replace(/(?:[A-Za-z]:[\\/]|\/(?:home|Users|var|tmp|srv|opt)\/).*$/gi,'[path]')
    .replace(/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/g,'[ip]')
    .replace(/\b(?:[\w-]+\.)+[a-z]{2,}:\d+\b/gi,'[server]')
    .replace(/[a-z0-9_=-]{32,}/gi,'[value]').slice(0,460)).slice(-150).join('\n');
}
export function Report({id}:{id:string}){
 const [value,set]=useState<string|null>(null),[message,note]=useState('');
 const preview=async()=>{try{const r=await invoke<{text:string}>('call',{action:'logs',payload:{id}});set(cleanReport(r.text));note('')}catch(e){note(String(e))}};
 const save=async()=>{try{const ok=await invoke<boolean>('save_diagnostic',{text:value});if(ok){note(t("报告已保存"));set(null)}}catch(e){note(String(e))}};
 return <><button className="button" onClick={preview}>{t("整理错误报告")}</button>
 {value!==null&&<><p>{value?t("已过滤常见敏感信息。请检查并删去私人内容再保存，报告不会自动上传。"):t("最近的日志中没有可导出的错误。")}</p>
 {value&&<><textarea aria-label={t("报告预览")} rows={7} style={{width:'100%'}} value={value} onChange={e=>set(e.target.value)}/><button className="button" onClick={save}>{t("保存到电脑")}</button></>}
 <button className="text-link" onClick={()=>set(null)}>{t("关闭")}</button></>}
 {message&&<p role="status">{message}</p>}</>
}
