import React from 'react';
import {t} from './i18n';
import {Select} from './Select';

type Options={display:string;width?:number;height?:number;jvm:string};
const sizes=[[1280,720,'720p'],[1920,1080,'1080p'],[2560,1440,'1440p'],[3840,2160,'4K']] as const;
export function LaunchOptions({value,onChange,server,children}:{value:Options;onChange:(v:Options)=>void;server:boolean;children?:React.ReactNode}){
 const patch=(part:Partial<Options>)=>onChange({...value,...part});
 const [custom,setCustom]=React.useState(false);
 const selected=sizes.find(([w,h])=>w===value.width&&h===value.height);
 const useCustom=custom||!selected;
 return <>
  {!server&&<div className="launch-display">
   <strong>{t("打开游戏时")}</strong>
   <div className="launch-choices" role="group" aria-label={t("显示模式")}>
    {([['default',t("跟随游戏")],['window',t("窗口")],['fullscreen',t("全屏")]] as const).map(([display,name])=>
     <button key={display} type="button" className="button" aria-pressed={value.display===display}
      onClick={()=>patch({display,width:value.width||1920,height:value.height||1080})}>{name}</button>)}
   </div>
   {value.display==='window'&&<>
    <label>{t("窗口大小")}
     <Select value={useCustom?'custom':selected?.[2]} onChange={e=>{
      const size=sizes.find(s=>s[2]===e.target.value);
      setCustom(!size);
      if(size)patch({width:size[0],height:size[1]});
     }}>
      {sizes.map(([w,h,title])=><option key={title} value={title}>{title} · {w} × {h}</option>)}
      <option value="custom">{t("自定义")}</option>
     </Select>
    </label>
    {useCustom&&<div className="form-grid">
     <label>{t("宽度")}<input required type="number" min={320} max={16384} value={value.width||''} onChange={e=>patch({width:Number(e.target.value)})}/></label>
     <label>{t("高度")}<input required type="number" min={240} max={16384} value={value.height||''} onChange={e=>patch({height:Number(e.target.value)})}/></label>
    </div>}
   </>}
  </div>}
  <details className="advanced-settings">
   <summary>{t("高级设置")}</summary>
   {children}
  <label>{t("JVM 性能参数")}
   <textarea rows={3} maxLength={2048} spellCheck={false} placeholder="-XX:+UseG1GC -XX:MaxGCPauseMillis=100" value={value.jvm} onChange={e=>patch({jvm:e.target.value})}/>
   <small>{t("留空使用默认值。参数以空格或换行分隔，内存请在上方设置。部分选项取决于 Java 版本。")}</small>
  </label>
  <details><summary>{t("支持的参数")}</summary>
   <small style={{overflowWrap:'anywhere'}}>-XX:+UseG1GC · -XX:+UseZGC · -XX:+UseParallelGC · -XX:+UseSerialGC<br/>
    -XX:±AlwaysPreTouch · -XX:±UseStringDeduplication · -XX:±DisableExplicitGC · -XX:±ParallelRefProcEnabled<br/>
    -XX:MaxGCPauseMillis=1…60000 · -XX:ParallelGCThreads=1…256 · -XX:ConcGCThreads=1…256 · -XX:ActiveProcessorCount=1…256 · -XX:InitiatingHeapOccupancyPercent=1…100
   </small>
  </details>
  <button type="button" className="text-link" onClick={()=>patch({jvm:''})}>{t("清空性能参数")}</button>
 </details>
 </>
}
