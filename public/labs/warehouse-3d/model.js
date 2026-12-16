export function groupParts(parts) {
  const groups=new Map();
  for(const p of parts){
    const location=p.locationName||p.locationCode||"保管場所未設定", bin=p.caseNumber||"ケース未設定";
    const key=JSON.stringify([p.locationId??null,location,bin]);
    if(!groups.has(key)) groups.set(key,{key,location,bin,parts:[]});
    groups.get(key).parts.push(p);
  }
  return [...groups.values()].sort((a,b)=>a.location.localeCompare(b.location,"ja",{numeric:true})||a.bin.localeCompare(b.bin,"ja",{numeric:true}));
}

export function matches(p,q) {
  const s=[p.modelNumber,p.name,p.manufacturer,p.categoryParentName,p.categoryName,p.locationName,p.locationCode,p.caseNumber].filter(Boolean).join(" ").toLowerCase();
  return q.trim().toLowerCase().split(/\s+/).every(w=>s.includes(w));
}

export function project([x,y,z],yaw,pitch) {
  const a=yaw*Math.PI/180,b=pitch*Math.PI/180,v=x*Math.sin(a)+z*Math.cos(a);
  return [x*Math.cos(a)-z*Math.sin(a),-y*Math.cos(b)+v*Math.sin(b),y*Math.sin(b)+v*Math.cos(b)];
}
