/* global document, window, fetch, AbortController, URLSearchParams */
import { groupParts, matches, project } from "./model.js";
const $=id=>document.getElementById(id), svgNS="http://www.w3.org/2000/svg";
const LIMIT=1000, SIZE=200, GROUPS=18;
let parts=[],groups=[],page=0,selected=null,controller=null;
const el=(tag,attrs)=>{const e=document.createElementNS(svgNS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));return e;};
const query=()=>$("query").value;
const visible=()=>groups.slice(page*GROUPS,(page+1)*GROUPS);
let game=null, rendererPending=true, generation=0;

// The normal SPA never imports this module. Even on the lab page, allow
// the shell to paint before downloading/compiling the WebGL renderer.
async function startGame(){
  const token=++generation;
  rendererPending=true;
  $("gpu-status").textContent="3D読み込み中…";
  await new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)));
  if(token!==generation)return;
  try{
    const {createGame}=await import("./game.js");
    if(token!==generation)return;
    game=createGame($("game"),{onPick:choose,onStatus:s=>{$("gpu-status").textContent=s;}});
    $("game").closest(".viewport").hidden=false;
    $("scene").hidden=true;
    $("fallback-controls").hidden=true;
  }catch{
    if(token!==generation)return;
    $("game").closest(".viewport").hidden=true;
    $("scene").hidden=false;
    $("fallback-controls").hidden=false;
    $("gpu-status").textContent="WebGL非対応";
  }
  rendererPending=false;
  $("guide").disabled=!game||!selected;
  if(game)settings();else draw();
}
function draw(){
  if(rendererPending)return;
  if(game){game.update(visible(),g=>g.parts.some(v=>matches(v,query())),selected,Boolean(query().trim()));return;}

  const yaw=Number($("yaw").value),pitch=Number($("pitch").value),zoom=Number($("zoom").value)/100;
  const p=v=>project(v,yaw,pitch), faces=[],labels=[],nodes=[],points=[];
  const rackCount=Math.max(1,Math.ceil(visible().length/6)),w=rackCount*4.5,d=4;
  function box(x,y,z,a,b,c,color,key){
    const v=[[x,y,z],[x+a,y,z],[x+a,y,z+c],[x,y,z+c],[x,y+b,z],[x+a,y+b,z],[x+a,y+b,z+c],[x,y+b,z+c]].map(p);
    points.push(...v);
    [[0,1,2,3],[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]].forEach((f,i)=>{
      const ps=f.map(j=>v[j]);faces.push({ps,depth:ps.reduce((n,t)=>n+t[2],0)/4,color,key,i});
    });
  }
  points.push(...[[-1,0,-1],[w,0,-1],[w,0,d],[-1,0,d]].map(p));
  for(let x=-1;x<=w;x++){const a=p([x,0,-1]),b=p([x,0,d]);nodes.push(el("line",{x1:a[0],y1:a[1],x2:b[0],y2:b[1],class:"grid"}));}
  for(let z=-1;z<=d;z++){const a=p([-1,0,z]),b=p([w,0,z]);nodes.push(el("line",{x1:a[0],y1:a[1],x2:b[0],y2:b[1],class:"grid"}));}
  for(let r=0;r<rackCount;r++){
    const x=r*4.5,z=0;
    for(const dx of [0,3.48])for(const dz of [0,1.68])box(x+dx,0,z+dz,.12,3.1,.12,"#7893a3",null);
    for(const y of [.1,1.08,2.06,3.04])box(x,y,z,3.6,.1,1.8,"#506b7b",null);
  }
  visible().forEach((g,i)=>{
    const rack=Math.floor(i/6),slot=i%6,x=rack*4.5+.2+(slot%2)*1.65,y=.22+Math.floor(slot/2)*.98,z=.22;
    const hit=g.parts.some(v=>matches(v,query()));
    const color=selected===g.key?"#ffbf58":query().trim()?hit?"#38c58b":"#637381":"#45a8d3";
    box(x,y,z,1.45,.72,1.35,color,g.key);
    const at=p([x+.73,y+.83,z+.68]);labels.push({at,text:String(page*GROUPS+i+1)});
  });
  const xs=points.map(v=>v[0]),ys=points.map(v=>v[1]),minX=Math.min(...xs),minY=Math.min(...ys),ww=Math.max(...xs)-minX,hh=Math.max(...ys)-minY;
  const width=Math.max(ww,hh*1.6)*1.15/zoom,height=width/1.6;
  $("scene").setAttribute("viewBox",[minX+(ww-width)/2,minY+(hh-height)/2,width,height].join(" "));
  faces.sort((a,b)=>a.depth-b.depth);
  for(const f of faces){
    const poly=el("polygon",{points:f.ps.map(v=>v.slice(0,2).join(",")).join(" "),fill:f.color,opacity:f.i===0?.75:1,class:f.key?"bin":""});
    if(f.key)poly.addEventListener("click",()=>choose(f.key));nodes.push(poly);
  }
  for(const l of labels){const t=el("text",{x:l.at[0],y:l.at[1],"text-anchor":"middle"});t.textContent=l.text;nodes.push(t);}
  $("scene").replaceChildren(...nodes);
}
function choose(key){
  selected=key;const g=groups.find(v=>v.key===key);if(!g)return;$("guide").disabled=!game;
  const h=document.createElement("strong");h.textContent=g.location+" / "+g.bin;
  const list=document.createElement("ul");
  for(const p of g.parts.filter(v=>matches(v,query()))){
    const li=document.createElement("li"),a=document.createElement("a");a.href="/parts/"+p.id;a.textContent=p.modelNumber+" — "+p.name;
    li.append(a,document.createTextNode("　在庫 "+p.stockQuantity));list.append(li);
  }
  $("details").replaceChildren(h,list);
  for(const b of $("bins").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.key===key));
  draw();
}
function render(){
  $("bins").replaceChildren();selected=null;$("guide").disabled=true;$("details").textContent="棚の箱または一覧を選択してください。";
  visible().forEach((g,i)=>{
    const b=document.createElement("button");b.type="button";b.dataset.key=g.key;b.setAttribute("aria-pressed","false");
    b.textContent=(page*GROUPS+i+1)+"　"+g.location+" / "+g.bin+"（"+g.parts.length+"種類）";b.addEventListener("click",()=>choose(g.key));$("bins").append(b);
  });
  const max=Math.max(1,Math.ceil(groups.length/GROUPS));$("page").textContent=(page+1)+" / "+max;$("prev").disabled=page===0;$("next").disabled=page+1>=max;draw();
}
function focus(){
  const i=groups.findIndex(g=>g.parts.some(p=>matches(p,query())));page=i<0?0:Math.floor(i/GROUPS);render();
  $("status").textContent=parts.filter(p=>matches(p,query())).length+"件一致（取得済み "+parts.length+"件の範囲）";
}
async function load(){
  if(controller)return;
  const c=new AbortController();controller=c;$("load").disabled=true;$("status").textContent="読み込み中…";
  const timer=window.setTimeout(()=>c.abort(),20000), rows=new Map();let total=0;
  try{
    for(let i=1;i<=LIMIT/SIZE;i++){
      const params=new URLSearchParams({page:String(i),pageSize:String(SIZE),archived:"active",sort:"createdAt",direction:"asc"});
      const r=await fetch("/api/parts?"+params,{method:"GET",credentials:"same-origin",cache:"no-store",redirect:"error",signal:c.signal});
      if(!r.ok)throw Error("HTTP "+r.status);
      const v=await r.json();if(!Array.isArray(v.data)||v.data.length>SIZE||!Number.isSafeInteger(v.total)||v.total<0)throw Error("invalid response");
      total=v.total;
      for(const x of v.data){
        if(!x||!Number.isSafeInteger(x.id)||x.id<=0||typeof x.modelNumber!=="string"||!Number.isFinite(x.stockQuantity))throw Error("invalid part");
        const s=k=>typeof x[k]==="string"?x[k]:"";
        rows.set(x.id,{id:x.id,modelNumber:s("modelNumber"),name:s("name"),manufacturer:s("manufacturer"),categoryName:s("categoryName"),categoryParentName:s("categoryParentName"),locationId:Number.isSafeInteger(x.locationId)?x.locationId:null,locationName:s("locationName"),locationCode:s("locationCode"),caseNumber:s("caseNumber"),stockQuantity:x.stockQuantity});
      }
      if(v.data.length<SIZE||i*SIZE>=total)break;
    }
    if(c.signal.aborted)return;
    parts=[...rows.values()];groups=groupParts(parts);page=0;$("query").value="";$("query").disabled=false;
    $("status").textContent=parts.length+" / "+total+"件を取得"+(parts.length<total?"（一部のみ・検索範囲に注意）":"");render();
  }catch{ $("status").textContent="取得に失敗しました。認証・通信を確認して再実行してください。"; }
  finally{window.clearTimeout(timer);controller=null;$("load").disabled=false;}
}
$("load").addEventListener("click",()=>void load());$("query").addEventListener("input",focus);
$("prev").addEventListener("click",()=>{if(page>0){page--;render();}});$("next").addEventListener("click",()=>{if((page+1)*GROUPS<groups.length){page++;render();}});
for(const id of ["yaw","pitch","zoom"])$(id).addEventListener("input",draw);
$("reset").addEventListener("click",()=>{$("yaw").value="35";$("pitch").value="35";$("zoom").value="100";draw();});
function settings(){if(!game)return;game.settings({mode:$("mode").value,quality:$("quality").value,resolution:Number($("resolution").value),cap:Number($("cap").value),fov:Number($("fov").value),sensitivity:Number($("sensitivity").value)});draw();}
$("game-reset").addEventListener("click",()=>game?.reset());
for(const id of ["mode","quality","resolution","cap","fov","sensitivity"])$(id).addEventListener("change",settings);
$("guide").addEventListener("click",()=>{if(selected)game?.guide(selected);});
window.addEventListener("pagehide",()=>{
  generation++;
  rendererPending=true;
  controller?.abort();
  game?.dispose();
  game=null;
});
window.addEventListener("pageshow",e=>{if(e.persisted)void startGame();});
void startGame();
