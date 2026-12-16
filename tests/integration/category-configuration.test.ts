import { expect, it } from "vitest";
import { createTestClient } from "./harness";

it("saves new definitions and headers atomically and hides a used specification without losing inventory",async()=>{
  const c=createTestClient();
  const id=(await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"Config atomic"})})).body.data.id;
  const path="/api/categories/"+id;
  const put=(suffix:string,body:unknown)=>c.request(path+suffix,{method:"PUT",body:JSON.stringify(body)});
  const attr={key:"package",label:"パッケージ",dataType:"text",isSearchable:true,sortOrder:0};
  const header={attributeIndex:0,label:"パッケージ",isVisible:true,sortOrder:0};
  expect((await put("/configuration",{attributes:[attr],headers:[header]})).response.status).toBe(200);
  const definition=(await c.request(path+"/attributes")).body.data[0];
  const saved=(await c.request(path+"/headers")).body.data[0];
  expect(saved.attributeDefinitionId).toBe(definition.id);
  const part=await c.request("/api/parts",{method:"POST",body:JSON.stringify({categoryId:id,modelNumber:"A1",name:"A1",stockQuantity:1,attributes:[{key:"package",label:"パッケージ",value:"0603"}]})});
  expect(part.response.status).toBe(201);
  expect((await put("/configuration",{attributes:[{...attr,id:definition.id}],headers:[{...header,id:saved.id,isVisible:false}]})).response.status).toBe(200);
  expect((await c.request(path+"/headers")).body.data[0].isVisible).toBe(false);
  expect((await c.request("/api/parts/"+part.body.data.id)).body.data.attributeValues[0].displayValue).toBe("0603");
  const rejected=await put("/configuration",{attributes:[{...attr,id:definition.id,dataType:"number"}],headers:[{...header,id:saved.id}]});
  expect(rejected.response.status).toBe(409);
  expect((await c.request(path+"/headers")).body.data[0].isVisible).toBe(false);
  expect((await c.request(path+"/attributes")).body.data[0].dataType).toBe("text");
  expect((await put("/configuration",{attributes:[],headers:[]})).response.status).toBe(409);
  expect((await put("/configuration",{attributes:[{...attr,id:definition.id}],headers:[{...header,attributeIndex:99}]})).response.status).toBe(400);
  const other=(await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"Other config"})})).body.data.id;
  expect((await c.request("/api/categories/"+other+"/headers",{method:"PUT",body:JSON.stringify([{attributeDefinitionId:definition.id,label:"foreign"}])})).response.status).toBe(400);
  expect((await put("/headers",[{label:"orphan"}])).response.status).toBe(400);
  expect((await c.request(path+"/headers")).body.data[0].id).toBe(saved.id);
});

it("rolls back a new specification if a later header statement fails",async()=>{
  const c=createTestClient();
  const id=(await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"Config rollback"})})).body.data.id;
  const path="/api/categories/"+id;
  await c.db.exec("CREATE TRIGGER reject_test_header BEFORE INSERT ON category_list_headers WHEN NEW.label='reject-test' BEGIN SELECT RAISE(ABORT,'test header failure'); END;");
  const result=await c.request(path+"/configuration",{method:"PUT",body:JSON.stringify({
    attributes:[{key:"new-spec",label:"new-spec",dataType:"text"}],
    headers:[{attributeIndex:0,label:"reject-test"}],
  })});
  expect(result.response.status).toBe(500);
  expect(result.body.error.code).toBe("DB_ERROR");
  expect((await c.request(path+"/attributes")).body.data).toEqual([]);
  expect((await c.request(path+"/headers")).body.data).toEqual([]);
});
