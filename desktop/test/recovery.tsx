import {LaunchOptions} from '../src/LaunchOptions';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {TrashPanel} from '../src/Trash';
import {WorldBackups} from '../src/WorldBackups';
import {setLocale} from '../src/i18n';
setLocale('zh-CN');
const root=createRoot(document.getElementById('root')!);
const item={instance:{instanceId:'a',name:'山海'},config:{server:false},running:false};
const mode=location.hash.slice(1);
const calls:any[]=[];
const mock=(window as any);
mock.calls=calls;
mock.__TAURI_INTERNALS__={invoke:async (_:string,req:any)=>{
 calls.push(req);
 if(req.action==='trash-list')return [{name:'山海',id:'a',minecraft:'1.21.1',deletedAt:1700000000}];
 if(req.action==='world-backups')return {items:[{name:'山海',folder:'world',minecraft:'1.21.1',id:'b',createdAt:1700000000,reason:'手动备份'}]};
 return {jobId:'j'};
}};
function Preferences(){
 const [value,change]=React.useState({jvm:'',display:'default'});
 return <><LaunchOptions value={value} onChange={change} server={false}/><output>{JSON.stringify(value)}</output></>
}
mock.render=(jobs:any[]=[])=>root.render(mode==='options'?<Preferences/>:mode==='worlds'
 ? <WorldBackups item={item} jobs={jobs}/>
 : <TrashPanel item={mode==='restore'?undefined:item} jobs={jobs} onComplete={result=>{mock.outcome=result}}/>);
mock.render();
