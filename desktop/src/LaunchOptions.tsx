import React from 'react';
import {t} from './i18n';
import {Select} from './Select';

type Options={display:string;width?:number;height?:number;jvm:string};
export function LaunchOptions({value,onChange,server}:{value:Options;onChange:(v:Options)=>void;server:boolean}){
 const patch=(part:Partial<Options>)=>onChange({...value,...part});
 return <details className="advanced-settings">
  <summary>{server?t("JVM 性能参数"):t("画面与 JVM 性能参数")}</summary>
  {!server&&<>
   <label>{t("显示模式")}
    <Select value={value.display} onChange={e=>patch({display:e.target.value,width:value.width??1920,height:value.height??1080})}>
     <option value="default">{t("跟随游戏设置")}</option>
     <option value="window">{t("指定窗口尺寸")}</option>
     <option value="fullscreen">{t("全屏启动")}</option>
    </Select>
   </label>
   {value.display==='window'&&<>
    <div className="form-grid">
     <label>{t("宽度")}<input required type="number" min={320} max={16384} value={value.width||''} onChange={e=>patch({width:Number(e.target.value)})}/></label>
     <label>{t("高度")}<input required type="number" min={240} max={16384} value={value.height||''} onChange={e=>patch({height:Number(e.target.value)})}/></label>
    </div>
    <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{[[1280,720],[1920,1080],[2560,1440],[3840,2160]].map(([width,height])=>
     <button type="button" className="button" key={width} onClick={()=>patch({width,height})}>{width} × {height}</button>)}</div>
   </>}
  </>}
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
  <button type="button" className="text-link" onClick={()=>onChange({display:'default',jvm:''})}>{t("恢复默认启动参数")}</button>
 </details>
}
