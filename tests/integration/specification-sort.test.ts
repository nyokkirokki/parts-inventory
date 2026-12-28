import {expect,it} from "vitest";
import {createTestClient} from "./harness";

it("sorts specification values before pagination across parent and child rows, and leaves missing values last",async()=>{
  const c=createTestClient();
  const post=(path:string,body:unknown)=>c.request(path,{method:"POST",body:JSON.stringify(body)});
  const parent=(await post("/api/categories",{name:"Sort parent"})).body.data.id;
  const child=(await post("/api/categories",{name:"Sort child",parentId:parent})).body.data.id;
  for(const id of [parent,child]){
    expect((await c.request("/api/categories/"+id+"/attributes",{method:"PUT",body:JSON.stringify([{key:id===parent?"package":"child-package",label:"パッケージ",dataType:"text"}])})).response.status).toBe(200);
  }
  const def=(await c.request("/api/categories/"+parent+"/attributes")).body.data[0].id;
  for(const [id,model,value] of [[parent,"A","1206"],[child,"B","0603"],[parent,"C","0805"],[child,"D",""]] as const){
    expect((await post("/api/parts",{categoryId:id,modelNumber:model,name:model,stockQuantity:1,attributes:value?[{key:id===parent?"package":"child-package",label:"パッケージ",value}]:[]})).response.status).toBe(201);
  }
  const get=async(direction:string,page:number,sort="mixed_attr_"+def,categoryId=parent)=>{
    const res=await c.request("/api/parts?categoryId="+categoryId+"&sort="+sort+"&direction="+direction+"&pageSize=2&page="+page);
    expect(res.response.status).toBe(200);return res.body.data.map((v:{modelNumber:string})=>v.modelNumber);
  };
  expect(await get("asc",1)).toEqual(["B","C"]);
  expect(await get("asc",2)).toEqual(["A","D"]);
  expect(await get("desc",1)).toEqual(["A","C"]);
  expect(await get("desc",2)).toEqual(["B","D"]);
  expect(await get("asc",1,"attr_child-package",child)).toEqual(["B","D"]);
});

it("finds legacy-only attributes with exact and numeric filters",async()=>{
  const c=createTestClient();
  const cat=(await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"Legacy search"})})).body.data.id;
  const part=await c.request("/api/parts",{method:"POST",body:JSON.stringify({categoryId:cat,modelNumber:"L",name:"L",stockQuantity:1,attributes:[{key:"old",value:"2.5"},{key:"style",value:"THD"}]})});
  expect(part.response.status).toBe(201);
  for(const attrs of [{old:{op:"gte",val:2}},{style:{op:"eq",val:"THD"}},{style:{op:"contains",val:"TH"}}]){
    const params=new URLSearchParams({categoryId:String(cat),attrs:JSON.stringify(attrs)});
    const result=await c.request("/api/parts?"+params);
    expect(result.response.status).toBe(200);expect(result.body.data.map((p:{id:number})=>p.id)).toEqual([part.body.data.id]);
  }
  const result=await c.request("/api/parts?"+new URLSearchParams({categoryId:String(cat),attrs:JSON.stringify({old:{op:"lt",val:2}})}));
  expect(result.body.data).toEqual([]);
});

it("returns existing imported capacitor specifications and sorts legacy Japanese keys across pages",async()=>{
  const c=createTestClient();
  const post=(path:string,body:unknown)=>c.request(path,{method:"POST",body:JSON.stringify(body)});
  const parent=(await post("/api/categories",{name:"コンデンサ"})).body.data.id;
  const child=(await post("/api/categories",{name:"セラミック",parentId:parent})).body.data.id;
  const specs=[{key:"package",label:"パッケージ",dataType:"text"},{key:"voltage",label:"定格電圧",dataType:"text"},{key:"capacitance",label:"静電容量",dataType:"text"},{key:"material",label:"材質",dataType:"text"}];
  expect((await c.request("/api/categories/"+parent+"/attributes",{method:"PUT",body:JSON.stringify(specs)})).response.status).toBe(200);
  for(const [model,pkg] of [["A","2012"],["B","1608"],["C",""]] as const){
    expect((await post("/api/parts",{categoryId:child,modelNumber:model,name:model,stockQuantity:1,attributes:pkg?[{key:"パッケージ",value:pkg},{key:"耐圧",value:"50V"},{key:"静電容量",value:"0.1uF"},{key:"材質",value:"セラミック"}]:[]})).response.status).toBe(201);
  }
  const defs=(await c.request("/api/categories/"+parent+"/attributes")).body.data;
  const def=defs.find((a:{key:string})=>a.key==="package");
  const result=await c.request("/api/parts?categoryId="+parent+"&sort=mixed_attr_"+def.id+"&direction=asc&pageSize=2");
  expect(result.response.status).toBe(200);
  expect(result.body.data.map((p:{modelNumber:string})=>p.modelNumber)).toEqual(["B","A"]);
  const {resolveSpecColumnValue}=await import("../../src/web/lib/spec-column-value");
  expect(Object.fromEntries(defs.map((d:import("../../src/shared/types").AttributeDefinition)=>[d.key,resolveSpecColumnValue(result.body.data[0],d,true)?.display]))).toEqual({package:"1608",voltage:"50V",capacitance:"0.1uF",material:"セラミック"});
  const last=await c.request("/api/parts?categoryId="+parent+"&sort=mixed_attr_"+def.id+"&direction=asc&pageSize=2&page=2");
  expect(last.body.data[0].modelNumber).toBe("C");
});

it("orders electrical values by SI magnitude before pagination and filters aliases in base units",async()=>{
  const c=createTestClient();
  const post=(path:string,body:unknown)=>c.request(path,{method:"POST",body:JSON.stringify(body)});
  const categoryId=(await post("/api/categories",{name:"SI test"})).body.data.id;
  const defs=[{key:"capacitance",label:"静電容量",dataType:"text",unit:"F"},
    {key:"resistance",label:"抵抗値",dataType:"number",unit:"Ω"}];
  expect((await c.request("/api/categories/"+categoryId+"/attributes",{method:"PUT",body:JSON.stringify(defs)})).response.status).toBe(200);
  const create=(name:string,attributes:unknown[])=>post("/api/parts",{categoryId,name,modelNumber:name,stockQuantity:1,attributes});
  for(const [name,key,value,unit,r,ru] of [
    ["A","静電容量","820p","F","1G","Ω"],
    ["B","capacitance","680","pF","5","MΩ"],
    ["C","capacitance","560pF","","4.7kΩ","Ω"],
    ["D","capacitance","47u","F","2m","Ω"],
    ["E","capacitance","47","pF","3µ","Ω"],
    ["F","capacitance","100","nF","4nΩ",""],
    ["G","capacitance","bad","F","5p","Ω"],
  ]) {
    const res=await create(name,[{key,value,unit},{key:"resistance",value:r,unit:ru}]);
    expect(res.response.status).toBe(201);
    if(name==="D"){
      const detail=await c.request("/api/parts/"+res.body.data.id);
      expect(detail.body.data.attributes).toContainEqual(expect.objectContaining({key:"capacitance",value:"47u",unit:"F"}));
    }
    if(name==="C") expect(res.body.data.attributeValues.find((a:{key:string})=>a.key==="resistance").displayValue).toBe("4.7kΩ");
  }
  const get=async(sort:string,direction:string,page=1,attrs?:unknown)=>{
    const params=new URLSearchParams({categoryId:String(categoryId),sort,direction,page:String(page),pageSize:"4"});
    if(attrs)params.set("attrs",JSON.stringify(attrs));
    const res=await c.request("/api/parts?"+params);
    expect(res.response.status,JSON.stringify(res.body.error)).toBe(200);
    return res.body.data.map((p:{name:string})=>p.name);
  };
  expect(await get("attr_capacitance","desc")).toEqual(["D","F","A","B"]);
  expect(await get("attr_capacitance","desc",2)).toEqual(["C","E","G"]);
  expect(await get("attr_capacitance","asc")).toEqual(["E","C","B","A"]);
  expect(await get("attr_resistance","asc")).toEqual(["G","F","E","D"]);
  expect(await get("attr_resistance","asc",2)).toEqual(["C","B","A"]);
  expect(await get("attr_resistance","desc")).toEqual(["A","B","C","D"]);
  expect(await get("attr_capacitance","asc",1,{capacitance:"0.82nF"})).toEqual(["A"]);
  expect(await get("attr_capacitance","asc",1,{capacitance:{op:"gte",val:"100n"}})).toEqual(["F","D"]);
  expect(await get("attr_resistance","desc",1,{resistance:{op:"gt",val:"4.7k"}})).toEqual(["A","B"]);
  const suggestions=await c.request("/api/parts/attribute-values?key=capacitance");
  expect(suggestions.body.data).toContainEqual({value:"820p",unit:"F",count:1});
  expect(await get("attr_capacitance","asc",1,{capacitance:"680pF"})).toEqual(["B"]);
  const micro=await create("micro",[{key:"capacitance",value:"22u",unit:"F"}]);
  const saved=await c.request("/api/parts/"+micro.body.data.id);
  expect(saved.body.data.attributes[0].value).toBe("22u");
  expect(saved.body.data.attributeValues[0].displayValue).toBe("22uF");
  expect((await create("dup",[{key:"capacitance",value:"22u"},{key:"静電容量",value:"47u"}])).response.status).toBe(400);
});

it("keeps browser and SQLite comparisons equivalent for typed and imported quantities",async()=>{
  const {engineeringValue}=await import("../../src/shared/engineering");
  const {engineeringSql}=await import("../../src/worker/features/parts/engineering-sql");
  const c=createTestClient();
  for(const [key,value,unit,base] of [
    ["capacitance","22u","F","F"],["capacitance","0.022","mF","F"],
    ["capacitance","22000nF","","F"],["capacitance","1μ","F","F"],
    ["capacitance","00022","uF","F"],["capacitance","22u","nF","F"],
    ["resistance","1.e3","Ω","Ω"],["resistance","1k","KΩ","Ω"],["resistance","1M","mΩ","Ω"],
    ["resistance","0","Ω","Ω"],["resistance","1MΩ","","Ω"],
    ["resistance","4.7","kΩ","Ω"],["resistance",".1m","Ω","Ω"],
    ["frequency","16M","Hz","Hz"],["power_rating","1/4","W","W"],
    ["tolerance","±5","%","%"],["capacitance","???","F","F"],
  ]) {
    const row=await c.db.prepare("SELECT "+engineeringSql+" AS n FROM (SELECT ? AS raw, ? AS unit, ? AS base_unit)").bind(value,unit,base).first<{n:number|null}>();
    expect(row?.n,value+unit).toBe(engineeringValue(key,value,unit));
  }
});

it("orders atto through exa across mixed unit formats and filters equivalent values", async () => {
  const c = createTestClient();
  const post = (url: string, body: unknown) => c.request(url, {method:"POST", body:JSON.stringify(body)});
  const categoryId = (await post("/api/categories", {name:"SI extremes"})).body.data.id;
  const def = {key:"resistance", label:"抵抗値", dataType:"text", unit:"Ω"};
  await c.request("/api/categories/"+categoryId+"/attributes", {method:"PUT",body:JSON.stringify([def])});
  const ascending = ["1a", "1f", "1p", "1E3", "1T", "1P", "1E"];
  for (const name of ["1P", "1p", "1E", "1a", "1T", "1f", "1E3"]) {
    const [value,unit] = ["1f","1T"].includes(name) ? ["1",name.slice(1)+"Ω"] : [name,"Ω"];
    const res = await post("/api/parts", {categoryId, modelNumber:name+"-idx"+ascending.indexOf(name), name, stockQuantity:1,
      attributes:[{key:def.key,value,unit}]});
    expect(res.response.status).toBe(201);
  }
  const query = async (direction:string, val?:string) => {
    const params = new URLSearchParams({categoryId:String(categoryId), sort:"attr_resistance",direction});
    if (val) params.set("attrs",JSON.stringify({resistance:val}));
    const res = await c.request("/api/parts?"+params);
    expect(res.response.status).toBe(200);
    return res.body.data.map((p:{name:string})=>p.name);
  };
  expect(await query("asc")).toEqual(ascending);
  expect(await query("desc")).toEqual([...ascending].reverse());
  expect(await query("asc","1e-18")).toEqual(["1a"]);
  expect(await query("asc","1000PΩ")).toEqual(["1E"]);
});

it("matches case-sensitive prefixes in both fields and handles decimal exponents", async () => {
  const c = createTestClient();
  const create = (url:string, data:unknown) => c.request(url,{method:"POST",body:JSON.stringify(data)});
  const categoryId = (await create("/api/categories",{name:"Prefix search"})).body.data.id;
  for (const [name,value,unit] of [["mega","1M","Ω"],["milli","1","mΩ"],["exp","1.e3","Ω"]]) {
    const result = await create("/api/parts",{categoryId,name,modelNumber:name,stockQuantity:1,
      attributes:[{key:"resistance",value,unit}]});
    expect(result.response.status).toBe(201);
  }
  for(const [op,val,expected] of [["contains","1M","mega"],["contains","1m","milli"],["eq","1k","exp"]]){
    const params=new URLSearchParams({categoryId:String(categoryId),attrs:JSON.stringify({resistance:{op,val}})});
    const result=await c.request("/api/parts?"+params);
    expect(result.body.data.map((row:{name:string})=>row.name)).toEqual([expected]);
  }
});

it("rejects conflicting units on create and edit but preserves untouched legacy entries", async () => {
  const c=createTestClient();
  const categoryId=(await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"Unit validation"})})).body.data.id;
  const write = async (value: string, id?: number) => {
    const url = id ? "/api/parts/" + id : "/api/parts";
    const editRevision = id ? (await c.request(url)).body.data.editRevision : undefined;
    return c.request(url, {
      method: id ? "PUT" : "POST",
      body: JSON.stringify({
        categoryId, editRevision, modelNumber: "R", name: id ? "edited" : "initial", stockQuantity: 1,
        attributes: [{ key: "抵抗値", value, unit: "nΩ" }],
      }),
    });
  };
  expect((await write("22u")).response.status).toBe(400);
  const id=(await write("22")).body.data.id;
  expect((await write("33M",id)).response.status).toBe(400);
  await c.db.prepare("UPDATE part_attributes SET value='22u' WHERE part_id=?").bind(id).run();
  const saved=await write("22u",id);
  expect(saved.response.status).toBe(200);
  expect(saved.body.data.attributes[0]).toMatchObject({value:"22u",unit:"nΩ"});
});
