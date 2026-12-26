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

it("detaches only explicitly selected category definitions and keeps values available for reuse", async () => {
  const c = createTestClient();
  const post = (path:string, data:unknown) => c.request("/api/"+path, {method:"POST",body:JSON.stringify(data)});
  const id = (await post("categories",{name:"MCU test"})).body.data.id;
  const other = (await post("categories",{name:"Other MCU test"})).body.data.id;
  const base = "/api/categories/"+id;
  const save = (data:unknown) => c.request(base+"/configuration",{method:"PUT",body:JSON.stringify(data)});
  const attr = {key:"item-c4ij73",label:"実装形態",dataType:"text"};
  const config = {attributes:[attr],headers:[{attributeIndex:0,label:attr.label}]};
  expect((await save(config)).response.status).toBe(200);
  const def = (await c.request(base+"/attributes")).body.data[0];
  const part = {categoryId:id, modelNumber:"P1",name:"P1",stockQuantity:1,attributes:[{key:attr.key,value:"SMD"}]};
  const partId = (await post("parts",part)).body.data.id;
  const second = (await post("parts",{...part, modelNumber:"P2"})).body.data.id;
  await c.db.prepare("DELETE FROM part_attributes WHERE part_id=?").bind(second).run();
  await post("parts",{...part,categoryId:other,modelNumber:"P3",attributes:[{key:"other",value:"test"}]});
  const empty = {attributes:[],headers:[]};
  expect((await save(empty)).response.status).toBe(409);
  expect((await save({...empty,deleteAttributeIds:[999999]})).response.status).toBe(400);
  expect((await c.request(base+"/free-attributes")).body.data).toEqual([]);
  const detach = {...empty,deleteAttributeIds:[def.id]};
  await c.db.prepare("UPDATE part_attributes SET value='different' WHERE part_id=?").bind(partId).run();
  expect((await save(detach)).response.status).toBe(409);
  expect((await c.request(base+"/headers")).body.data).toHaveLength(1);
  await c.db.prepare("UPDATE part_attributes SET value='SMD' WHERE part_id=?").bind(partId).run();
  expect((await save(detach)).response.status).toBe(200);
  for (const suffix of ["/headers","/attributes"]) expect((await c.request(base+suffix)).body.data).toEqual([]);
  for (const pid of [partId,second]) {
    const saved = (await c.request("/api/parts/"+pid)).body.data;
    expect(saved.attributes).toMatchObject([{key:attr.key,label:attr.label,value:"SMD"}]);
    expect(saved.attributeValues).toEqual([]);
  }
  expect((await c.request(base+"/free-attributes")).body.data).toEqual([{key:attr.key,label:attr.label,unit:null}]);
  expect((await save(config)).response.status).toBe(200);
  expect((await c.request("/api/parts/"+second)).body.data.attributeValues[0].valueText).toBe("SMD");
});

it("removes a visible numeric specification while keeping the voltage and unit on the part", async () => {
  const c = createTestClient();
  const id = (await c.request("/api/categories",{method:"POST",body:JSON.stringify({name:"電源テスト"})})).body.data.id;
  const path = "/api/categories/" + id;
  const save = (data:unknown) => c.request(path+"/configuration",{method:"PUT",body:JSON.stringify(data)});
  const voltage = {key:"max_input_voltage",label:"最大入力電圧",dataType:"number",unit:"V"};
  const builtin = {fieldKey:"modelNumber",label:"型番"};
  expect((await save({attributes:[voltage],headers:[builtin,{attributeIndex:0,label:voltage.label,isVisible:true}]})).response.status).toBe(200);
  const definition = (await c.request(path+"/attributes")).body.data[0];
  const part = await c.request("/api/parts",{method:"POST",body:JSON.stringify({
    categoryId:id,modelNumber:"TEST12",name:"電源",stockQuantity:1,
    attributes:[{key:voltage.key,label:voltage.label,value:"12",unit:"V"}],
  })});
  expect(part.response.status).toBe(201);
  expect((await save({attributes:[],headers:[builtin],deleteAttributeIds:[definition.id]})).response.status).toBe(200);
  expect((await c.request(path+"/attributes")).body.data).toEqual([]);
  expect((await c.request(path+"/headers")).body.data).toMatchObject([builtin]);
  const saved = (await c.request("/api/parts/"+part.body.data.id)).body.data;
  expect(saved.attributes).toMatchObject([{key:voltage.key,label:voltage.label,value:"12",unit:"V"}]);
});
