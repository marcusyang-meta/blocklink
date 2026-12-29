import {SkinPanel,type PlayerSkin} from './PlayerSkin';
import React,{useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {ServiceMessage,t} from './i18n';
import {Select} from './Select';
type Json=Record<string,any>;
export function Wardrobe({player,skin}:{player:string,skin:PlayerSkin}){
 const [image,preview]=useState(''),[variant,setVariant]=useState('classic'),[busy,lock]=useState(false),[message,note]=useState(''),[capes,show]=useState<Json[]|null>(null),[reset,confirmReset]=useState(false);
 const choose=async(file?:File)=>{
  if(!file)return;
  preview('');note('');lock(true);confirmReset(false);
  try{
   if(file.type!=='image/png'||file.size>1048576)throw Error();
   const head=new DataView(await file.slice(0,24).arrayBuffer());
   if(head.getUint32(0)!==0x89504e47||head.getUint32(16)!==64||![32,64].includes(head.getUint32(20)))throw Error();
   const bmp=await createImageBitmap(file);
   try{
    const canvas=document.createElement('canvas');
    canvas.width=64;canvas.height=bmp.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error();
    ctx.drawImage(bmp,0,0);preview(canvas.toDataURL('image/png'))
   }finally{bmp.close()}
  }catch{note(t("请选择 64×64 或 64×32 的 PNG 皮肤。"))}finally{lock(false)}
 };
 const apply=async(action:string,cape?:string)=>{
  lock(true);note('');
  try{
   const value=await invoke<Json>('call',{action:'wardrobe',payload:{player,action,cape,...(action==='skin'?{variant,image:image.split(',')[1]}:{})}});
   if(action==='view'){show(value.capes);return}
   if(!value.saved)throw Error(t("外观没有保存，请重试。"));
   if(action==='cape'||action==='hide')show(list=>list?.map(c=>({...c,active:c.id===cape}))||[]);
   else {preview('');skin.refresh()}
   note(t("已保存，重新进入游戏后查看。"));confirmReset(false)
  }catch(e){note(String(e))}finally{lock(false)}
 };
 return <details className="advanced-settings"><summary>{t("皮肤和披风")}</summary>
 <SkinPanel skin={skin} image={image} variant={variant}/>
 <p>{t("更改会同步到当前微软账户。")}</p>
 <label>{t("选择皮肤图片")}<input disabled={busy} type="file" accept="image/png" onChange={e=>{void choose(e.target.files?.[0]);e.target.value=''}}/></label>
 {image&&<><label>{t("手臂宽度")}<Select value={variant} onChange={e=>setVariant(e.target.value)}><option value="classic">{t("标准")}</option><option value="slim">{t("纤细")}</option></Select></label>
 <button type="button" disabled={busy} className="button primary" onClick={()=>apply('skin')}>{t("使用这张皮肤")}</button></>}
 <div className="discover-buttons">
 <button type="button" disabled={busy} className="button" onClick={()=>reset?apply('reset'):confirmReset(true)}>{reset?t("确认恢复默认皮肤"):t("恢复默认皮肤")}</button>
 {reset&&<button type="button" className="button" onClick={()=>confirmReset(false)}>{t("取消")}</button>}
 <button type="button" className="button" disabled={busy} onClick={()=>apply('view')}>{t("查看我的披风")}</button></div>
 {capes?.length===0&&<p>{t("这个账户还没有披风。")}</p>}
 {capes?.map(c=><button type="button" className="button" disabled={busy} key={c.id} onClick={()=>apply(c.active?'hide':'cape',c.active?undefined:c.id)}>{c.active?t("隐藏 {0}",c.name):t("穿戴 {0}",c.name)}</button>)}
 {message&&<p role="status"><ServiceMessage text={message}/></p>}</details>
}
