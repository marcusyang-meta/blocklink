import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const src=fs.readFileSync('src/skin.ts','utf8');
const {outputText}=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {renderSkin}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
function render(height,slim){
 const draws=[],flips=[];
 const ctx={save(){},restore(){},translate(){},scale(x){flips.push(x)},drawImage(_, ...coords){draws.push(coords)}};
 globalThis.document={createElement:()=>({getContext:()=>ctx,toDataURL:()=>String(draws.length)})};
 try{
  const result=renderSkin({width:64,height},slim);
  assert.deepEqual(draws[2],[4,0,8,8,0,0,8,8]);
  for(const [x,y,w,h] of draws){assert.ok(x+w<=64&&y+h<=height)}
  return {draws,flips};
 }finally{delete globalThis.document}
}
test('modern skin includes hat, jacket and slim sleeves',()=>{
 const {draws}=render(64,true);
 assert.deepEqual(draws[1],[40,8,8,8,4,0,8,8]);
 assert.deepEqual(draws[8],[20,36,8,12,4,8,8,12]);
 assert.deepEqual(draws[10],[52,52,3,12,12,8,3,12]);
 assert.equal(render(64,false).draws[4][2],4);
});
test('legacy skin mirrors the limbs and rejects invalid sizes',()=>{
 assert.deepEqual(render(32,false).flips,[-1,-1]);
 assert.throws(()=>render(48,true));
});
