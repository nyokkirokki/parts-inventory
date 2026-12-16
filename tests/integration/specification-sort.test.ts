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
