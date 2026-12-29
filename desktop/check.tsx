import React from 'react';
import {createRoot} from 'react-dom/client';
import {usePlayerSkin,SkinPanel} from './src/PlayerSkin';
const root=createRoot(document.querySelector('#root')!);
function fixture(color:string){
 const c=document.createElement('canvas');c.width=c.height=64;
 const x=c.getContext('2d')!;x.fillStyle=color;x.fillRect(8,8,8,8);x.fillRect(20,20,8,12);
 x.fillStyle='blue';x.fillRect(40,8,1,1);
 return {image:c.toDataURL().split(',')[1],slim:true}
}
const red=fixture('red'),green=fixture('lime');
let release,tries=0;
window.__TAURI_INTERNALS__={invoke:async(_,args)=>{
 const id=args.payload.player;
 if(id==='A')return new Promise(resolve=>{release=()=>resolve(red)});
 if(id==='B')return green;
 if(id==='C'&&++tries===1)throw Error('offline');
 if(!id)throw Error('no player');
 return red;
}};
function Check({player}){
 const skin=usePlayerSkin(player);
 return <>{skin.current?.face&&<img id="face" src={skin.current.face}/>}<SkinPanel skin={skin} image="" variant="slim"/></>
}
const show=player=>root.render(<Check player={player}/>);
const pause=()=>new Promise(resolve=>setTimeout(resolve,40));
async function wait(fn){for(let i=0;i<100;i++){if(fn())return;await pause()}throw Error('timeout '+document.body.innerText)}
async function pixel(selector,x,y,expected){
 const img=document.querySelector(selector);await img.decode();
 const ctx=document.createElement('canvas').getContext('2d');
 ctx.drawImage(img,0,0);
 if(ctx.getImageData(x,y,1,1).data.join(',')!==expected)throw Error(selector+' incorrect pixel');
}
async function run(){
 show('A');await wait(()=>release);show('B');await wait(()=>document.querySelector('#face'));
 release();await pause();
 await pixel('#face',1,1,'0,255,0,255');await pixel('#face',0,0,'0,0,255,255');
 await pixel('img[alt]',6,10,'0,255,0,255');
 console.log('Passed: late reply ignored, face, hat, full body pixels');
 show(undefined);await wait(()=>!document.querySelector('img'));
 show('C');await wait(()=>tries===1&&document.querySelector('button'));
 document.querySelector('button').click();
 await wait(()=>document.querySelector('#face'));await pixel('#face',1,1,'255,0,0,255');
 console.log('Passed: offline clear and error retry');
 document.body.insertAdjacentHTML('beforeend','<div id="passed">OK</div>');
}
run().catch(e=>console.error(e.message));
