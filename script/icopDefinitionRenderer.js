(function(global){
'use strict';
const entries=Object.values(global.ICOP_DEFINITION_DATA.entries);
const signature=code=>code?.startsWith('W')?code:String(code||'')[0]+String(code||'')[2]+String(code||'').slice(4,10);
const index=new Map(entries.map(e=>[signature(e.code),e]));
for (const entry of Object.values(global.ICOP_BASIC_WSSI || {})) {
 const key=signature(entry.code);
 if (!index.has(key)) index.set(key,entry);
}
// WSPI motif length, then paths [filled, vertices] from the ICOPS pattern files.
const weatherPatterns = {
  "WA-DPXITCZ-L---": [[27,[[false,[[6,-5],[6,5]]],[false,[[9,-5],[9,5]]],[false,[[18,-5],[18,5]]],[false,[[21,-5],[21,5]]],[false,[[24,-5],[24,5]]],[false,[[0,-5],[3,-5],[6,-5],[9,-5],[12,-5],[15,-5],[18,-5],[21,-5],[24,-5],[27,-5]]],[false,[[0,5],[3,5],[6,5],[9,5],[12,5],[15,5],[18,5],[21,5],[24,5],[27,5]]]]]],
  "WA-DBAI-----A--": [[6,[[false,[[0,0],[2,0],[4,0]]],[false,[[2,0],[2,2]]]]]],
  "WA-DIPFF---L---": [[4,[[false,[[0,-1],[2,-1],[4,-1]]],[false,[[0,1],[2,1]]]]]],
  "WO-DIOCS---L---": [[12,[[false,[[6,-2],[6,2]]],[false,[[0,0],[3,0],[6,0],[9,0],[12,0]]]]]],
  "WO-DIOL----L---": [[2,[[false,[[0,-1],[2,-1]]],[false,[[0,1],[2,1]]]]]],
  "WO-DIOLF---L---": [[10,[[false,[[4,-1],[4,1]]],[false,[[0,-1],[2,-1],[4,-1],[6,-1],[8,-1],[10,-1]]],[false,[[0,1],[2,1],[4,1],[6,1],[8,1],[10,1]]]]]],
  "WO-DHDDA----A--": [[2,[[true,[[0,-2],[2,-2],[2,0],[0,0],[0,-2]]],[true,[[1,-2],[3,-2],[3,0],[1,0],[1,-2]]]]],[2,[[true,[[0,0],[2,0],[2,2],[0,2],[0,0]]],[true,[[1,0],[3,0],[3,2],[1,2],[1,0]]]]]],
  "WO-DL-RA---L---": [[6,[[false,[[0,0],[2,0],[4,0]]],[false,[[2,0],[2,2]]]]]],
};
// Type 26 uses two centerline ends and a third point defining the half-width.
for (const [code, base64] of [
 ['G*G*GABB--****X', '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'],
 ['G*G*GABH--****X', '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']
]) {
 const entry=index.get(signature(code));
 if(entry)index.set(signature(code), {...entry, patterns:[{base64}]});
}
for (const [code, name, points] of [
 ['G*G*GAY---****X', '접근제한지역', [[-10,-30],[-5,-5],[0,10],[20,20],[40,15],[75,10],[95,5],
   [100,-10],[100,-25],[85,-60],[65,-70],[15,-80],[0,-75],[-5,-75],[-10,-55]]],
 ['G*G*GAZ---****X', '비행장지대', [[-95,0],[-90,10],[-80,20],[-25,25],[10,30],[75,20],[90,10],
   [100,0],[100,-5],[90,-15],[75,-20],[-85,-20]]]
]) {
 index.set(signature(code), {code,name,type:28,min:3,max:1000,points,style:{},labels:[],fields:[],patterns:[],plainArea:true});
}
for (const [code, name, support] of [
 ['G*T*A-----****X', '주공후속', false],
 ['G*T*AS----****X', '후속지원', true]
]) {
 index.set(signature(code), {code, name, type:10, min:2, max:2, support,
   points:[[90,0],[-90,0]], style:{}, labels:[{name:'LBT',text:'%T'}], fields:[], patterns:[]});
}
// G-G-GAS-------X.wssi defines a three-point example with two
// independently styled ends and an optional base symbol at point 1.
// Keep this definition available when the Windows SDK rejects its PTC rule.
const searchAreaCode='G*G*GAS---****X';
index.set(signature(searchAreaCode),{
 code:searchAreaCode,name:'수색정찰지역',type:34,min:3,max:4,
 asset:'G-G-GAS-------X.wssi',points:[[-75,0],[50,50],[50,-50]],
 style:{lc:'-2',lw:'0.1',fc:'0'},
 defaults:{A:'SFGPUCR----F--*/B=F/',ATL:'18,4,2',ATR:'18,4,2',PTC:'3'},
 labels:[{name:'LBC',text:'%A'}],fields:[],patterns:[]
});
const definition=code=>index.get(signature(code));
const yes=v=>v===true||v==='true'||v==='1';
const num=(v,d)=>Number.isFinite(Number(v))&&v!==''?Number(v):d;
function valuesFor(e,values){return {...e.defaults,...Object.fromEntries(e.fields.map(f=>[f.key,f.default??''])),...values};}
function requirements(code,values={}){const e=definition(code);if(!e)return null;const count=e.type===34?Math.max(3,Math.min(4,Math.round(num(values.PTC,3)))):null;return {min:count||e.min,max:count||e.max};}
function sample(code,values={}){const e=definition(code),r=requirements(code,values);let pts=e.points.slice();if(pts.length>1&&JSON.stringify(pts[0])===JSON.stringify(pts.at(-1)))pts.pop();while(pts.length<r.min)pts.push([pts.length*50,pts.length%2*40]);return pts.slice(0,r.max).map(p=>({lon:127+p[0]/10000,lat:37-p[1]/10000}));}
function iconImage(code){
 if(!code)return null;const text=String(code).split('/')[0];const assets=global.ICOP_VECTOR_DATA?.assets||{};
 const key=Object.keys(assets).find(name=>signature(name.replace(/\.wssi$/,'').replace(/_C$/,''))===signature(text));
 if(!key)return null;
 try {return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(global.IcopSvgRenderer.render({icopSvgAsset:key},text,{size:40}));}catch{return null;}
}
function supportsField(code,key){
 const e=definition(code);if(!e)return false;
 if(/^DEF_|^(V|LB|DTL)/.test(key))return true;
 if(['SFD','INT','COL','T1','ICO','ICON','ICP','ICS','ICE','RPT','LNT','SAT','EAT','ATL','ATR','ATS','ATE','AT'].includes(key))return true;
 if(key==='PTC')return e.type===34;
 if(['AM','AM1','AM2'].includes(key))return [16,18,30].includes(e.type);
 if(['Q','Z'].includes(key))return e.type===40;
 return e.labels.some(l=>String(l.text).includes('%'+key)) || key==='A'&&[34,40].includes(e.type);
}
function render(code,coordinates,name,rawValues={}){
 const e=definition(code);if(!e)throw Error('원본 부호 정의를 찾을 수 없습니다.');const v=valuesFor(e,rawValues),req=requirements(code,v);
 if(!Array.isArray(coordinates)||coordinates.length<req.min||coordinates.length>req.max)throw Error(`${req.min}${req.max!==req.min?'~'+req.max:''}개 기준점이 필요합니다.`);
 if(coordinates.some(p=>!Number.isFinite(p.lon)||!Number.isFinite(p.lat)))throw Error('유효하지 않은 좌표입니다.');
 const origin=coordinates[0],cos=Math.max(.01,Math.cos(origin.lat*Math.PI/180));
 const local=coordinates.map(p=>[(p.lon-origin.lon)*111320*cos,(p.lat-origin.lat)*111320]);
 const geo=p=>[origin.lon+p[0]/(111320*cos),origin.lat+p[1]/111320];
 const features=[];const sourceColor=e.style.lc?.startsWith('#')?('#'+e.style.lc.slice(-6)):code[1]==='H'?'#ff3030':code[1]==='F'?'#30bfff':'#ffff00';
 const color=rawValues.DEF_LC||(/^#[0-9a-f]{6}$/i.test(String(v.COL))?v.COL:sourceColor);const width=Math.max(1,Math.min(20,num(v.DEF_LW,2)));
 const props={strokeColor:color,strokeWidth:width,lineOpacity:1};
 if(String(v.LNT).split(',')[0]==='2')props.strokeDasharray=[6,6];
 const feature=(type,coords,properties)=>features.push({type:'Feature',geometry:{type,coordinates:coords},properties});
 const line=pts=>{if(pts.length>1)feature('LineString',pts.map(geo),{...props});};
 const polygon=pts=>{const closed=[...pts,pts[0]];const p={...props,fillColor:v.DEF_FC||color,fillOpacity:yes(v.DEF_FILL)?.2:0};if(e.patterns.length)p.fillPattern='data:image/png;base64,'+e.patterns[0].base64;feature('Polygon',[closed.map(geo)],p);};
 const resolve=txt=>String(txt??'').replace(/%([A-Z]+\d*)/g,(_,k)=>String(v[k]??'')).replace(/\\/g,'\n');
 const text=(p,txt)=>{const label=resolve(txt);if(label)feature('Point',geo(p),{label,fontColor:color,fontSize:12});};
 const image=(p,code)=>{const image=iconImage(code);if(image)feature('Point',geo(p),{image});else if(code)text(p,String(code));};
 const xs=local.map(p=>p[0]),ys=local.map(p=>p[1]);let left=Math.min(...xs),right=Math.max(...xs),bottom=Math.min(...ys),top=Math.max(...ys);
 const center=[(left+right)/2,(bottom+top)/2];let span=Math.max(right-left,top-bottom,100),gap=span*.06;
 const cap=(end,prev,spec)=>{const parts=String(spec??'0').split(','),kind=num(parts[0],0);if(!kind)return;const dx=end[0]-prev[0],dy=end[1]-prev[1],len=Math.hypot(dx,dy);if(!len)return;const ux=dx/len,uy=dy/len,size=span*.07*Math.max(.2,num(parts[1],7)/7),w=size*.6*Math.max(.2,num(parts[2],5)/5);const back=[end[0]-ux*size,end[1]-uy*size];if(kind===18)line([[end[0]-uy*w,end[1]+ux*w],[end[0]+uy*w,end[1]-ux*w]]);else line([[back[0]-uy*w,back[1]+ux*w],end,[back[0]+uy*w,back[1]-ux*w]]);};
 let path=local;
 if(e.type===10 && typeof e.support==='boolean'){
   // ICOPS point 1 is the tip and point 2 is the tail.
   const [tip,tail]=local;
   const dx=tip[0]-tail[0],dy=tip[1]-tail[1];
   if(Math.hypot(dx,dy)<0.01)throw Error('서로 다른 두 기준점이 필요합니다.');
   const at=(along,across)=>[tail[0]+dx*along-dy*across,tail[1]+dy*along+dx*across];
   const shaft=points=>line(points.map(([x,y])=>at(x,y)));
   const notch=e.support?[[.05,0]]:[];
   shaft([[.41,0],[.36,.095],[0,.095],...notch,[0,-.095],[.36,-.095],[.41,0]]);
   const startIndex=features.length;
   shaft([[.41,0],[.94,0]]);
   if(!e.support)features[startIndex].properties.strokeDasharray=[4,4];
   if(e.support){
     const arrow=[[.93,.035],[1,0],[.93,-.035],[.93,.035]].map(([x,y])=>geo(at(x,y)));
     feature('Polygon',[arrow],{...props,fillColor:color,fillOpacity:1});
   }else{
     shaft([[.91,.085],[1,0],[.91,-.085],[.91,-.045],[.96,0],[.91,.045],[.91,.085]]);
   }
   if(v.T)text(at(.63,.1),v.T);
   return {type:'FeatureCollection',features};
 }else if(e.type===26){
   const [a,b,edge]=local,dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
   if(length<.01)throw Error('매트 양 끝점이 서로 달라야 합니다.');
   const nx=-dy/length,ny=dx/length;
   const halfWidth=Math.abs((edge[0]-a[0])*nx+(edge[1]-a[1])*ny);
   if(halfWidth<.01)throw Error('세 번째 기준점으로 매트 폭을 지정하세요.');
   const side=(p,sign)=>[p[0]+sign*halfWidth*nx,p[1]+sign*halfWidth*ny];
   polygon([side(a,1),side(b,1),side(b,-1),side(a,-1)]);
   return {type:'FeatureCollection',features};
 }else if(e.plainArea){
   polygon(local);
   if(code.slice(4,7)==='GAZ'){
     const size=Math.min(right-left,top-bottom)*.12;
     const [x,y]=center;
     line([[x-size,y],[x+size,y]]);
     line([[x-size*.75,y-size*.75],[x+size*.75,y+size*.75]]);
   }
   return {type:'FeatureCollection',features};
 }else if([16,18].includes(e.type)){
   const radii=(e.type===18?[v.AM,v.AM1,v.AM2]:[v.AM]).map(x=>Math.max(1,num(x,100)));
   for(const radius of radii){const ring=Array.from({length:64},(_,i)=>[local[0][0]+radius*Math.cos(i*Math.PI/32),local[0][1]+radius*Math.sin(i*Math.PI/32)]);polygon(ring);}
   const radius=Math.max(...radii);left=-radius;right=radius;top=radius;bottom=-radius;span=radius*2;gap=span*.06;
 }else if(e.type===30){
   const a=local[0],b=local[1],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy)||1,half=Math.max(1,num(v.AM,70))/2;polygon([[a[0]-dy/len*half,a[1]+dx/len*half],[b[0]-dy/len*half,b[1]+dx/len*half],[b[0]+dy/len*half,b[1]-dx/len*half],[a[0]+dy/len*half,a[1]-dx/len*half]]);
 }else if(e.type===34){path=[local[1],local[0],...local.slice(2)];line(path);cap(path[0],path[1],v.ATL);cap(path.at(-1),path.at(-2),v.ATR);
 }else if(e.type===42){const c=local[0],a=local[1],b=local[2],radius=Math.hypot(a[0]-c[0],a[1]-c[1]);let start=Math.atan2(a[1]-c[1],a[0]-c[0]),end=Math.atan2(b[1]-c[1],b[0]-c[0]);if(end<start)end+=Math.PI*2;path=Array.from({length:49},(_,i)=>[c[0]+radius*Math.cos(start+(end-start)*i/48),c[1]+radius*Math.sin(start+(end-start)*i/48)]);line([c,...path,c]);
 }else if(e.type===43){const a=local[0],b=local[2],dx=b[0]-a[0],dy=b[1]-a[1],angle=Math.atan2(dy,dx),len=Math.hypot(dx,dy)||1,radius=Math.max(1,Math.abs((local[1][0]-a[0])*dy-(local[1][1]-a[1])*dx)/len);const arc=(c,start)=>Array.from({length:25},(_,i)=>[c[0]+radius*Math.cos(start+i*Math.PI/24),c[1]+radius*Math.sin(start+i*Math.PI/24)]);polygon([...arc(b,angle-Math.PI/2),...arc(a,angle+Math.PI/2)]);
 }else if(e.type===40){const speed=Math.max(0,num(v.Z,0)),angle=(270-num(v.Q,0))*Math.PI/180,len=500,tip=[Math.cos(angle)*len,Math.sin(angle)*len];line([[0,0],tip]);let remaining=Math.round(speed/5)*5,k=0;while(remaining>=5&&k<30){const dist=len-k*35,base=[Math.cos(angle)*dist,Math.sin(angle)*dist],flag=remaining>=10?130:65;line([base,[base[0]+Math.cos(angle+Math.PI/3)*flag,base[1]+Math.sin(angle+Math.PI/3)*flag]]);remaining-=remaining>=10?10:5;k++;}image([0,0],v.A);
 }else if(e.type!==24){if([26,28,41,35].includes(e.type))polygon(local);else line(local);cap(local[0],local[1],v.SAT??v.ATL??v.ATS);cap(local.at(-1),local.at(-2),v.EAT??v.ATR??v.ATE??v.AT);}
 const motifs = weatherPatterns[e.code];
 if (motifs) {
   const edge = e.type === 28 ? [...local, local[0]] : path;
   const total = edge.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-edge[i][0],p[1]-edge[i][1]),0);
   const unit = total / (16 * Math.max(...motifs.map(([length])=>length)));
   let carry = 0, index = 0;
   for (let i=1; i<edge.length && unit>0; i++) {
     const [a,b]=[edge[i-1],edge[i]];
     const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
     if (!length) continue;
     const ux=dx/length,uy=dy/length;
     let offset=carry;
     while (offset<length) {
       const [step, paths]=motifs[index++%motifs.length];
       const scale=Math.min(unit,(length-offset)/step);
       for(const [filled,vertices] of paths){
         const points=vertices.map(([x,y])=>[a[0]+ux*(offset+x*scale)+uy*y*scale,a[1]+uy*(offset+x*scale)-ux*y*scale]);
         if(filled && points.length>=3){
           feature('Polygon',[[...points,points[0]].map(geo)],{...props,fillColor:color,fillOpacity:1});
         }else line(points);
       }
       offset+=step*unit;
     }
     carry=offset-length;
   }
 }
 // Use original label definitions, including modifier substitutions, and edited placement fields.
 const labelMap=new Map(e.labels.map(l=>[l.name,l.text]));for(const f of e.fields)if(f.group==='geometry'&&f.type==='text'&&/^V|^LB|^DTL$/.test(f.key))labelMap.set(f.key,v[f.key]??'');
 const start=path[0],end=path.at(-1),anchor=key=>{
   if(['LBC','VCC','VMC','VC','LBM'].includes(key))return e.type===34?local[0]:center;
   if(key==='LBL')return [left-gap,center[1]];if(key==='LBR')return [right+gap,center[1]];
   if(/^VS|^LBS/.test(key))return start;if(/^VE|^LBE/.test(key))return end;
   return [/[LR]$/.test(key)?(key.endsWith('L')?left-gap:right+gap):/L/.test(key)?left-gap:/R/.test(key)?right+gap:center[0],/^VT|^V.T$/.test(key)?top+gap:/^VB|^V.B$/.test(key)?bottom-gap:center[1]];
 };
 for(const [key,original] of labelMap){if(!/^(V|LB|DTL)/.test(key))continue;const edited=Object.hasOwn(rawValues,key)?rawValues[key]:original;if(key==='LBC'&&String(edited).includes('%A'))image(anchor(key),v.A);else text(anchor(key),edited);}
 if(v.T1&&!e.labels.some(l=>String(l.text).includes('%T1')))text([center[0],bottom-gap],v.T1);
 if(v.SFD && v.SFD!=='none'){
   const y=v.SFD==='top'?top+gap*2:center[1];const start=features.length;
   line([[center[0]-span*.1,y],[center[0],y+span*.08],[center[0]+span*.1,y]]);
   if(features[start])features[start].properties.strokeDasharray=[5,5];
 }
 if(e.type===36 && num(v.INT,0)>0){
   const spacing=Math.max(span*.03,span*num(v.INT,10)/100);let carried=0;
   for(let i=1;i<local.length;i++){
     const a=local[i-1],b=local[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
     for(let d=spacing-carried;d<len;d+=spacing){const t=d/len;cap([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],a,v.AT||'1');}
     carried=(carried+len)%spacing;
   }
 }
 const ico=v.ICO||v.ICON;if(ico){if(yes(v.RPT))local.forEach(p=>image(p,ico));else{if(yes(v.ICS))image(start,ico);if(yes(v.ICE))image(end,ico);if(!yes(v.ICS)&&!yes(v.ICE))image(v.ICP==='top'?[center[0],top]:v.ICP==='bottom'?[center[0],bottom]:v.ICP==='left'?[left,center[1]]:v.ICP==='right'?[right,center[1]]:center,ico);}}
 if(!features.some(f=>f.properties.label||f.properties.image))text(center,name||v.T||e.name);
 return {type:'FeatureCollection',features};
}
global.IcopDefinitionRenderer={definition,requirements,sample,render,valuesFor,supportsField,version:1};
})(window);
