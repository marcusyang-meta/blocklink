import React from 'react';
import {t} from './i18n';
type Json=Record<string,any>;
export function Care({value,update,server}:{value:Json;update:(v:Json)=>void;server:boolean}){
 const toggle=(key:string,label:string)=><label className="checkbox"><input type="checkbox" checked={!!value[key]} onChange={e=>update({...value,[key]:e.target.checked})}/>{label}</label>;
 return <details className="advanced-settings"><summary>{t("自动照看")}</summary>
 {toggle('backup',t("每天自动备份世界"))}
 <small>{t("后台运行且游戏已停止时备份，游玩期间会等到下次空闲。备份占用本机空间。")}</small>
 {server&&<>
 {toggle('restart',t("意外退出后自动重启"))}
 <small>{t("等待 15 秒再尝试，10 分钟内最多 3 次。手动停止后不会重启。")}</small>
 {toggle('resume',t("后台重启后恢复之前运行的服务器"))}
 </>}
 </details>
}
