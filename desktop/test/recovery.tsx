import {DownloadSettings} from '../src/DownloadSettings';
import {Packs} from '../src/Packs';
import {Friends} from '../src/Friends';
import {BringServer} from '../src/BringServer';
import {Wardrobe} from '../src/Wardrobe';
import {Worlds} from '../src/Worlds';
import {LobbyRoom} from '../src/Lobby';
import {cleanReport} from '../src/Report';
import {Care} from '../src/Care';
import {InstalledMods} from '../src/InstalledMods';
import {Discover} from '../src/Discover';
import {Favorites} from '../src/Favorites';
import {LaunchOptions} from '../src/LaunchOptions';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {TrashPanel} from '../src/Trash';
import {WorldBackups} from '../src/WorldBackups';
import {setLocale} from '../src/i18n';
setLocale('zh-CN');
const root=createRoot(document.getElementById('root')!);
const item={instance:{instanceId:'a',name:'山海',minecraft:'1.21.1',loader:{kind:'fabric'}},config:{server:false},running:false};
const mode=location.hash.slice(1);
const calls:any[]=[];
const mock=(window as any);
mock.calls=calls;
mock.clean=cleanReport;
mock.__TAURI_INTERNALS__={invoke:async (_:string,req:any)=>{
 calls.push(req);
 if(req.action==='installed-mod-categories')return {entries:{}};
 if(req.action==='mod-labels')return {};
 if(req.action==='server-status')return {online:2,max:12,name:'1.21.1',ms:37,motd:'Test server'};
 if(req.action==='pack-search')return {hits:[],total_hits:0};
 if(req.action==='versions'||req.action==='pack-categories')return [];
 if(req.action==='pack-versions')return ['new','chosen'].map(id=>({project_id:'demo',name:id,id,game_versions:['1.21.1'],loaders:['fabric'],version_type:'release',files:[{filename:'pack.mrpack'}]}));
 if(req.action==='friend-list')return [{id:'f',name:'Alex',invite:'room'}];
 if(req.action==='friend-check')return {online:true};
 if(req.action==='crafty-preview'||req.action==='crafty-copy')return {jobId:req.action};
 if(req.action==='status'&&mode==='bring')return {jobs:[{id:'crafty-preview',status:'done',result:{world:'Old',files:2,mods:0,bytes:512,digest:'reviewed'}},{id:'crafty-copy',status:'done',result:{id:'new'}}]};
 if(req.action==='wardrobe')return req.payload.action==='view'?{capes:[{id:'example',name:'Test',active:false}]}:{saved:true};
 if(req.action==='peer-invite')return {invitation:'blocklink-peer:demo'};
 if(req.action==='peer-revoke')return {revoked:true};
 if(req.action==='gallery-list')return {packs:req.payload.kind==='resourcepack'?[{file:'test.zip',disabled:false}]:[]};
 if(req.action==='gallery-search')return {hits:[{project_id:'abc',title:'Example '+req.payload.kind,author:'Test'}],total_hits:1};
 if(req.action==='world-list')return {warnings:[],worlds:[{name:'Test',folder:'saved',minecraft:'1.21.1'}]};
 if(req.action==='trash-list')return [{name:'山海',id:'a',minecraft:'1.21.1',deletedAt:1700000000}];
 if(req.action==='world-backups')return {items:[{name:'山海',folder:'world',minecraft:'1.21.1',id:'b',createdAt:1700000000,reason:'手动备份'}]};
 return {jobId:'j'};
}};
function Preferences(){
 const [value,change]=React.useState({jvm:'',display:'default'});
 return <><LaunchOptions value={value} onChange={change} server={false}/><output>{JSON.stringify(value)}</output></>
}
function Auto(){const [value,set]=React.useState({});return <><Care value={value} update={set} server/><output>{JSON.stringify(value)}</output></>}
mock.render=(jobs:any[]=[])=>root.render(mode==='network'?<DownloadSettings refresh={async()=>{}}/>:mode==='share'?<Packs jobs={jobs} onRefresh={()=>{}} onOpen={()=>{}}/>:mode==='friends'?<Friends items={[{...item,config:{server:true},running:true,published:true}]} join={v=>{mock.review=v}}/>:mode==='bring'?<BringServer hostId="a" connection={{fingerprint:'mock',password:'fixture'}} confirmed clear={()=>{}}/>:mode==='skin'?<Wardrobe player="alex" skin={{current:{key:"alex"},refresh:()=>{}}}/>:mode==='copy'?<Worlds item={item} items={[item,{...item,instance:{...item.instance,instanceId:'b',name:'Forest'}}]} jobs={jobs} account={null} onPlay={()=>{}} onOpen={()=>{}} onError={e=>{throw Error(e)}}/>:mode==='invite'?<LobbyRoom id="a" configured={false} onRefresh={()=>{}}/>:mode==='care'?<Auto/>:mode==='mods'?<InstalledMods item={{...item,mods:[{modId:'iris',sha512:'sample',version:'1.0'}]}} busy={false} onRemove={()=>{}} onVersion={()=>{}} jobs={jobs}/>:mode==='favorites'?<Favorites disabled={false} join={v=>{mock.joined=v}}/>:mode==='discover'?<Discover item={item} jobs={jobs} refresh={async()=>{}} browse={()=>{}}/>:mode==='options'?<Preferences/>:mode==='worlds'
 ? <WorldBackups item={item} jobs={jobs}/>
 : <TrashPanel item={mode==='restore'?undefined:item} jobs={jobs} onComplete={result=>{mock.outcome=result}}/>);
mock.render();
