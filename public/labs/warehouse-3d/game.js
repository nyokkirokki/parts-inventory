/* global window, document, performance, requestAnimationFrame, cancelAnimationFrame */
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const norm=v=>{const l=Math.hypot(...v)||1;return v.map(x=>x/l);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const mul=(v,k)=>v.map(x=>x*k);
export function rayBox(origin,dir,box){
  let near=0,far=Infinity;
  for(let i=0;i<3;i++){
    const lo=box.pos[i],hi=lo+box.size[i];
    if(Math.abs(dir[i])<1e-8){if(origin[i]<lo||origin[i]>hi)return Infinity;continue;}
    const a=(lo-origin[i])/dir[i],b=(hi-origin[i])/dir[i];
    near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
    if(near>far)return Infinity;
  }
  return near;
}
export function blocked(x,z,obstacles,r=.28){
  return obstacles.some(b=>x+r>b.pos[0]&&x-r<b.pos[0]+b.size[0]&&z+r>b.pos[2]&&z-r<b.pos[2]+b.size[2]);
}
const palette={concrete:[.33,.38,.41],wall:[.52,.57,.59],steel:[.15,.25,.32],shelf:[.41,.46,.49],box:[.57,.38,.22],hit:[.12,.78,.43],muted:[.32,.37,.39],selected:[1,.64,.12],white:[.9,.93,.91],stripe:[.9,.65,.13],dark:[.12,.16,.18],avatar:[.17,.48,.67]};
export function warehouse(groups,match,selected,searching,quality="high"){
  const boxes=[],obstacles=[];
  const put=(pos,size,color,key=null,material=0)=>boxes.push({pos,size,color:palette[color]||color,key,material});
  put([-9,-.18,-11],[18,.18,22],"concrete",null,1);
  put([-9,0,-11],[.15,5.5,22],"wall");put([8.85,0,-11],[.15,5.5,22],"wall");
  put([-9,0,-11],[18,5.5,.15],"wall");put([-9,0,10.85],[18,5.5,.15],"wall");
  put([-9,5.5,-11],[18,.15,22],"dark");
  for(let z=-9;z<10;z+=4){
    put([-8.8,5.28,z],[17.6,.17,.16],"steel");
    put([-1.6,5.13,z],[3.2,.13,.3],"white",null,2);
  }
  for(const x of [-2.05,2.05])put([x,.012,-10],[.07,.015,20],"stripe");
  for(let r=0;r<Math.ceil(groups.length/6);r++){
    const x=r%2===0?-7:4,z=-8+Math.floor(r/2)*6.2;
    obstacles.push({pos:[x,0,z],size:[3,3.2,1.65]});
    for(const dx of [0,2.88])for(const dz of [0,1.53])put([x+dx,0,z+dz],[.12,3.2,.12],"steel");
    for(let level=0;level<4;level++)put([x,.09+level*.94,z],[3,.10,1.65],"shelf");
    for(let i=0;i<6;i++){
      const g=groups[r*6+i];if(!g)continue;
      const bx=x+.17+(i%2)*1.39,by=.22+Math.floor(i/2)*.94,bz=z+.16;
      const color=selected===g.key?"selected":searching?(match(g)?"hit":"muted"):"box";
      put([bx,by,bz],[1.27,.70,1.30],color,g.key,3);
      put([bx+.13,by+.37,bz+1.301],[.48,.19,.012],"white",g.key);
      if(quality!=="low"){
        put([bx+.61,by+.701,bz],[.09,.012,1.3],"stripe",g.key);
        put([bx+.61,by,bz+1.301],[.09,.70,.012],"stripe",g.key);
      }
    }
  }
  if(quality==="high")for(let z=-10;z<10;z+=2)for(const x of [-8.6,8.45])put([x,0,z],[.15,5.1,.17],"steel");
  return {boxes,obstacles};
}
const faces=[
  [[0,0,0],[0,1,0],[1,1,0],[1,0,0],[0,0,-1]],
  [[0,0,1],[1,0,1],[1,1,1],[0,1,1],[0,0,1]],
  [[0,0,0],[0,0,1],[0,1,1],[0,1,0],[-1,0,0]],
  [[1,0,0],[1,1,0],[1,1,1],[1,0,1],[1,0,0]],
  [[0,1,0],[0,1,1],[1,1,1],[1,1,0],[0,1,0]],
  [[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0,-1,0]]
];
function vertices(boxes){
  const out=[];
  for(const b of boxes)for(const f of faces)for(const i of [0,1,2,0,2,3]){
    const p=f[i].map((n,j)=>b.pos[j]+n*b.size[j]);
    out.push(...p,...f[4],...b.color,b.material||0);
  }
  return new Float32Array(out);
}
const vs=`attribute vec3 aPos;attribute vec3 aNormal;attribute vec3 aColor;attribute float aMaterial;
uniform vec3 uEye,uRight,uUp,uForward;uniform float uAspect,uFov;
varying vec3 vPos,vNormal,vColor;varying float vMat,vDepth;
void main(){vec3 d=aPos-uEye;float z=dot(d,uForward);gl_Position=vec4(dot(d,uRight)*uFov/uAspect,dot(d,uUp)*uFov,1.002*z-.2002,z);vPos=aPos;vNormal=aNormal;vColor=aColor;vMat=aMaterial;vDepth=z;}`;
const fs=`precision mediump float;varying vec3 vPos,vNormal,vColor;varying float vMat,vDepth;uniform float uQuality;
void main(){vec3 n=normalize(vNormal);float light=.42+.58*max(dot(n,normalize(vec3(-.4,.9,.3))),0.);vec3 c=vColor*light;
if(uQuality>0.5&&vMat<1.5&&vMat>.5){vec2 tile=abs(fract(vPos.xz/2.)-.5);float seam=step(.485,max(tile.x,tile.y));c*=1.-seam*.18;float grain=fract(sin(dot(floor(vPos.xz*90.),vec2(12.9898,78.233)))*43758.5453);c*=.91+.16*grain;}
if(uQuality>1.5&&vMat>2.5){float grain=fract(sin(dot(floor(vPos.xy*80.),vec2(12.9898,78.233)))*43758.5453);c*=.88+.2*grain;}
if(vMat>1.5&&vMat<2.5)c=vColor*1.15;
float fog=smoothstep(12.,32.,vDepth);gl_FragColor=vec4(mix(c,vec3(.13,.19,.23),fog*.65),1.);}`;
export function createGame(canvas,{onPick,onStatus}){
  const gl=canvas.getContext("webgl",{alpha:false,antialias:true,powerPreference:"low-power"});
  if(!gl)throw Error("WebGLを利用できません");
  function shader(type,code){const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s)||"shader");return s;}
  const program=gl.createProgram(),v=shader(gl.VERTEX_SHADER,vs),f=shader(gl.FRAGMENT_SHADER,fs);
  gl.attachShader(program,v);gl.attachShader(program,f);gl.linkProgram(program);gl.deleteShader(v);gl.deleteShader(f);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||"link");
  gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
  const staticBuffer=gl.createBuffer(),actorBuffer=gl.createBuffer();
  const loc=Object.fromEntries(["uEye","uRight","uUp","uForward","uAspect","uFov","uQuality"].map(n=>[n,gl.getUniformLocation(program,n)]));
  const attrib=["aPos","aNormal","aColor","aMaterial"].map(n=>gl.getAttribLocation(program,n));
  let world=warehouse([],()=>false,null,false,"medium"),count=0,quality="medium",resolution=.75,cap=30,mode="fps",fov=70,sensitivity=1;
  let position=[0,0,8],yaw=Math.PI,pitch=0,frame=0,last=0,lastDraw=0,dirty=true,disposed=false,drawCount=0,reportAt=0,measured=0;
  let keys=new Set(),pointers=new Map(),stick=[0,0],lookId=null,moveId=null;
  function upload(){const data=vertices(world.boxes);gl.bindBuffer(gl.ARRAY_BUFFER,staticBuffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);count=data.length/10;dirty=true;}
  function bind(buffer){gl.bindBuffer(gl.ARRAY_BUFFER,buffer);attrib.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,i===3?1:3,gl.FLOAT,false,40,i*12);});}
  function camera(){
    const forward=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
    const right=norm(cross(forward,[0,1,0])),up=cross(right,forward);
    let eye=add(position,[0,1.65,0]);
    if(mode==="tps"){
      const offset=add(mul(forward,-3.2),[0,1.05,0]);const d=norm(offset);
      const walls=world.boxes.filter(b=>b.pos[1]<1&&b.size[1]>2);
      let distance=Math.hypot(...offset);
      for(const b of walls)distance=Math.min(distance,Math.max(.2,rayBox(eye,d,b)-.22));
      eye=add(eye,mul(d,distance));
    }
    return {eye,forward,right,up};
  }
  function draw(){
    const scale=Math.min(2,window.devicePixelRatio||1)*resolution;
    const w=Math.min(2400,Math.max(1,Math.round(canvas.clientWidth*scale))),h=Math.min(1600,Math.max(1,Math.round(canvas.clientHeight*scale)));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    gl.viewport(0,0,w,h);gl.clearColor(.13,.19,.23,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const c=camera();for(const [name,val] of Object.entries({uEye:c.eye,uForward:c.forward,uRight:c.right,uUp:c.up}))gl.uniform3fv(loc[name],val);
    gl.uniform1f(loc.uAspect,w/h);gl.uniform1f(loc.uFov,1/Math.tan(fov*Math.PI/360));gl.uniform1f(loc.uQuality,quality==="high"?2:quality==="medium"?1:0);
    bind(staticBuffer);gl.drawArrays(gl.TRIANGLES,0,count);
    if(mode==="tps"){
      const [x,,z]=position;
      const data=vertices([{pos:[x-.22,.75,z-.15],size:[.44,.65,.30],color:palette.avatar},{pos:[x-.16,1.4,z-.16],size:[.32,.32,.32],color:[.76,.58,.42]},{pos:[x-.19,0,z-.13],size:[.16,.75,.26],color:palette.dark},{pos:[x+.03,0,z-.13],size:[.16,.75,.26],color:palette.dark}]);
      gl.bindBuffer(gl.ARRAY_BUFFER,actorBuffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);bind(actorBuffer);gl.drawArrays(gl.TRIANGLES,0,data.length/10);
    }
    onStatus(mode.toUpperCase()+" · "+w+"×"+h+" · "+quality.toUpperCase()+" · "+measured+" FPS (実描画)");
  }
  function movement(dt){
    let x=(keys.has("KeyD")||keys.has("ArrowRight")?1:0)-(keys.has("KeyA")||keys.has("ArrowLeft")?1:0)+stick[0],z=(keys.has("KeyW")||keys.has("ArrowUp")?1:0)-(keys.has("KeyS")||keys.has("ArrowDown")?1:0)-stick[1];
    if(!x&&!z)return false;
    const l=Math.max(1,Math.hypot(x,z)),speed=keys.has("ShiftLeft")?5:2.7;
    x/=l;z/=l;const dx=(-Math.cos(yaw)*x+Math.sin(yaw)*z)*dt*speed,dz=(Math.sin(yaw)*x+Math.cos(yaw)*z)*dt*speed;
    const nx=clamp(position[0]+dx,-8.45,8.45),nz=clamp(position[2]+dz,-10.45,10.45);
    if(!blocked(nx,position[2],world.obstacles))position[0]=nx;
    if(!blocked(position[0],nz,world.obstacles))position[2]=nz;
    return true;
  }
  function wake(){if(!disposed&&!document.hidden&&!frame){last=0;frame=requestAnimationFrame(tick);}}
  function tick(t){
    frame=0;if(disposed||document.hidden)return;const dt=Math.min(.05,(t-last)/1000||0);last=t;
    if(!document.hidden){if(movement(dt))dirty=true;if(dirty&&(!cap||t-lastDraw>=1000/cap-1)){draw();dirty=false;lastDraw=t;drawCount++;}if(!reportAt)reportAt=t;if(t-reportAt>=1000){measured=Math.round(drawCount*1000/(t-reportAt));drawCount=0;reportAt=t;onStatus(mode.toUpperCase()+" · "+canvas.width+"×"+canvas.height+" · "+quality.toUpperCase()+" · "+measured+" FPS (実描画)");}}else{drawCount=0;reportAt=0;}
    if(dirty||keys.size||stick.some(Boolean))frame=requestAnimationFrame(tick);else{last=0;reportAt=0;drawCount=0;}
  }
  function pick(cx,cy){
    const rect=canvas.getBoundingClientRect(),c=camera(),halfFov=Math.tan(fov*Math.PI/360);
    const nx=(2*(cx-rect.left)/rect.width-1)*halfFov*rect.width/rect.height,ny=(1-2*(cy-rect.top)/rect.height)*halfFov;
    const dir=norm(add(c.forward,add(mul(c.right,nx),mul(c.up,ny))));
    let best=Infinity,hit=null;
    for(const b of world.boxes){const d=rayBox(c.eye,dir,b);if(d<best){best=d;hit=b.key;}}
    if(hit)onPick(hit);
  }
  function down(e){
    if(e.pointerType==="mouse"&&e.button!==0)return;
    canvas.focus();canvas.setPointerCapture(e.pointerId);
    const rect=canvas.getBoundingClientRect(),move=e.pointerType!=="mouse"&&e.clientX-rect.left<rect.width*.35&&e.clientY-rect.top>rect.height*.48;
    if(move?moveId!==null:lookId!==null)return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,travel:0,move});
    if(move)moveId=e.pointerId;else lookId=e.pointerId;
  }
  function motion(e){
    const p=pointers.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;p.travel+=Math.hypot(dx,dy);
    if(p.move)stick=[clamp((p.x-p.sx)/45,-1,1),clamp((p.y-p.sy)/45,-1,1)];
    else{yaw-=dx*.005*sensitivity;pitch=clamp(pitch-dy*.005*sensitivity,-1.1,1.1);dirty=true;}
    wake();
  }
  function up(e){
    const p=pointers.get(e.pointerId);if(!p)return;pointers.delete(e.pointerId);
    if(p.move){moveId=null;stick=[0,0];}else{lookId=null;if(e.type==="pointerup"&&p.travel<7)pick(e.clientX,e.clientY);}
  }
  const controls=new Set(["KeyW","KeyA","KeyS","KeyD","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","ShiftLeft"]);
  function keydown(e){if(controls.has(e.code)){e.preventDefault();keys.add(e.code);wake();}}
  function keyup(e){keys.delete(e.code);}
  function clear(){keys.clear();pointers.clear();stick=[0,0];lookId=null;moveId=null;}
  const resize=()=>{dirty=true;wake();};
  const visibility=()=>{clear();if(document.hidden){cancelAnimationFrame(frame);frame=0;last=0;}else resize();};
  canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",motion);
  for(const name of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(name,up);
  canvas.addEventListener("keydown",keydown);window.addEventListener("keyup",keyup);canvas.addEventListener("blur",clear);window.addEventListener("blur",clear);window.addEventListener("resize",resize);
  const lost=e=>{e.preventDefault();disposed=true;cancelAnimationFrame(frame);clear();onStatus("GPUコンテキストが失われました。ページを再読み込みしてください。");};
  canvas.addEventListener("webglcontextlost",lost);
  document.addEventListener("visibilitychange",visibility);
  upload();wake();
  return {
    update(groups,match,selected,searching){if(disposed)return;world=warehouse(groups,match,selected,searching,quality);upload();wake();},
    settings(s){mode=s.mode;quality=s.quality;resolution=s.resolution;cap=s.cap;fov=clamp(s.fov,55,100);sensitivity=clamp(s.sensitivity,.4,2);dirty=true;wake();},
    guide(key){const b=world.boxes.find(v=>v.key===key&&v.material===3);if(!b||disposed)return;position=[b.pos[0]+b.size[0]/2,0,b.pos[2]+b.size[2]+1.8];yaw=Math.PI;pitch=Math.atan2(b.pos[1]+b.size[1]/2-1.65,2.45);dirty=true;wake();},
    reset(){position=[0,0,8];yaw=Math.PI;pitch=0;dirty=true;wake();},
    dispose(){disposed=true;cancelAnimationFrame(frame);clear();canvas.removeEventListener("pointerdown",down);canvas.removeEventListener("pointermove",motion);for(const name of ["pointerup","pointercancel","lostpointercapture"])canvas.removeEventListener(name,up);canvas.removeEventListener("keydown",keydown);canvas.removeEventListener("blur",clear);canvas.removeEventListener("webglcontextlost",lost);window.removeEventListener("keyup",keyup);window.removeEventListener("blur",clear);window.removeEventListener("resize",resize);document.removeEventListener("visibilitychange",visibility);gl.deleteBuffer(staticBuffer);gl.deleteBuffer(actorBuffer);gl.deleteProgram(program);}
  };
}
