import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {renderSkin} from './skin';
import {t} from './i18n';

async function decode(src:string,slim:boolean){
 const img=new Image();
 img.src=src;
 await img.decode();
 return renderSkin(img,slim);
}
type Result={key:string,face?:string,body?:string,error?:boolean};
export function usePlayerSkin(player?:string){
 const [revision,bump]=useState(0);
 const [result,set]=useState<Result>();
 const key=player+'-'+revision;
 useEffect(()=>{
  let cancelled=false;
  set(undefined);
  if(!player)return;
  async function load(){
   const data=await invoke<{image:string,slim:boolean}|null>('call',{action:'wardrobe',payload:{player,action:'preview'}});
   if(!data)return {key};
   return {key,...await decode('data:image/png;base64,'+data.image,data.slim)};
  }
  load().then(value=>{if(!cancelled)set(value)},()=>{if(!cancelled)set({key,error:true})});
  return ()=>{cancelled=true};
 },[key,player]);
 const current=player&&result?.key===key?result:undefined;
 return {current,refresh:()=>bump(n=>n+1)};
}
export type PlayerSkin=ReturnType<typeof usePlayerSkin>;
export function SkinPanel({skin,image,variant}:{skin:PlayerSkin,image:string,variant:string}){
 const [local,set]=useState('');
 useEffect(()=>{
  let cancelled=false;
  set('');
  if(image)decode(image,variant==='slim').then(s=>{if(!cancelled)set(s.body)},()=>{});
  return ()=>{cancelled=true};
 },[image,variant]);
 const {current,refresh}=skin;
 return <div style={{display:'flex',alignItems:'center',gap:18,justifyContent:'center',padding:12,background:'rgba(0,0,0,.16)',borderRadius:12,marginBottom:12}}>
  <div style={{textAlign:'center'}}>
  {current?.body?<><img style={{imageRendering:'pixelated',display:'block',margin:'0 auto 8px'}} width={80} height={160} alt={t("当前皮肤")} src={current.body}/><small>{t("当前皮肤")}</small></>:
   <p role="status">{!current?t("正在加载皮肤…"):current.error?t("暂时无法加载皮肤"):t("使用默认皮肤")}</p>}
  {current&&<div><button type="button" className="button" onClick={refresh}>{t("刷新皮肤")}</button></div>}
  </div>
  {image&&local&&<div style={{textAlign:'center'}}><img alt={t("皮肤预览")} src={local} width={80} height={160} style={{imageRendering:'pixelated',display:'block',marginBottom:8}}/><small>{t("皮肤预览")}</small></div>}
 </div>
}
