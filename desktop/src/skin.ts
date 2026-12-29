// Minecraft skin atlas, front view. Draw the outer layer after each base.
export function renderSkin(img:HTMLImageElement, slim:boolean){
 const modern=img.height===64;
 if(img.width!==64||(!modern&&img.height!==32))throw Error('Invalid skin');
 const canvas=document.createElement('canvas');
 canvas.width=16;canvas.height=32;
 const ctx=canvas.getContext('2d')!;
 ctx.imageSmoothingEnabled=false;
 function part(u:number,v:number,w:number,h:number,x:number,y:number,mirror=false){
  ctx.save();
  if(mirror){ctx.translate(2*x+w,0);ctx.scale(-1,1)}
  ctx.drawImage(img,u,v,w,h,x,y,w,h);
  ctx.restore();
 }
 part(8,8,8,8,4,0);
 part(40,8,8,8,4,0);
 const face=document.createElement('canvas');
 face.width=face.height=8;
 face.getContext('2d')!.drawImage(canvas,4,0,8,8,0,0,8,8);
 const w=modern&&slim?3:4;
 part(20,20,8,12,4,8);
 part(44,20,w,12,4-w,8);
 part(4,20,4,12,4,20);
 if(modern){
  part(36,52,w,12,12,8);
  part(20,52,4,12,8,20);
  part(20,36,8,12,4,8);
  part(44,36,w,12,4-w,8);
  part(52,52,w,12,12,8);
  part(4,36,4,12,4,20);
  part(4,52,4,12,8,20);
 }else{
  part(44,20,4,12,12,8,true);
  part(4,20,4,12,8,20,true);
 }
 return {face:face.toDataURL(),body:canvas.toDataURL()};
}
