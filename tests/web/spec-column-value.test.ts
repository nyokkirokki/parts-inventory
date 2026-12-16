import { describe, expect, it } from "vitest";
import type { AttributeDefinition, PartSummary } from "../../src/shared/types";
import { resolveSpecColumnValue } from "../../src/web/lib/spec-column-value";

const def: AttributeDefinition = { id: 1, categoryId: 1, key: "package", label: "パッケージ", dataType: "text", isSearchable: true, sortOrder: 0, createdAt: "", updatedAt: "" };
const base: PartSummary = { id: 1, categoryId: 1, categoryName: "抵抗", categorySlug: "resistor", modelNumber: "R1", name: "R1", stockQuantity: 1, lowStockThreshold: 0, searchText: "", createdAt: "", updatedAt: "", attributes: [], tags: [] };
const typed = { id: 1, partId: 1, attributeDefinitionId: 1, key: "package", label: "パッケージ", valueText: "0603", displayValue: "0603" };
describe("specification column values", () => {
  it("prefers the exact definition ID, then displays older stored attributes when typed values are absent", () => {
    const p = {...base, attributeValues:[typed], attributes:[{key:"package",value:"0805"}]};
    expect(resolveSpecColumnValue(p,def,false)).toEqual({display:"0603",sort:"0603"});
    expect(resolveSpecColumnValue({...p,attributeValues:[]},def,false)).toEqual({display:"0805",sort:"0805"});
  });
  it("matches a child's equivalent key and label but never a different or ambiguous specification", () => {
    const p = {...base,categoryId:2,attributeValues:[{...typed,attributeDefinitionId:2}]};
    expect(resolveSpecColumnValue(p,def,true)).toEqual({display:"0603",sort:"0603"});
    expect(resolveSpecColumnValue(p,def,false)).toBeNull();
    expect(resolveSpecColumnValue({...p,attributeValues:[{...typed,attributeDefinitionId:2,label:"別項目"}]},def,true)).toBeNull();
    expect(resolveSpecColumnValue({...p,attributeValues:[{...typed,attributeDefinitionId:2},{...typed,attributeDefinitionId:3}]},def,true)).toBeNull();
  });
  it("resolves a unique same-label child field with a different generated key", () => {
    const p = {...base,categoryId:2,attributeValues:[{...typed,attributeDefinitionId:2,key:"item-other"}]};
    expect(resolveSpecColumnValue(p,def,true)).toEqual({display:"0603",sort:"0603"});
  });
  it("preserves zero, units and real missing values", () => {
    const d = {...def,dataType:"number" as const,unit:"Ω"};
    expect(resolveSpecColumnValue({...base,attributes:[{key:"package",value:"0",unit:"Ω"}]},d,false)).toEqual({display:"0Ω",sort:0});
    expect(resolveSpecColumnValue({...base,categoryId:2,attributeValues:[{...typed,attributeDefinitionId:2,valueText:"10",valueNumber:10,displayValue:"10kΩ",unit:"kΩ"}]},d,true)).toEqual({display:"10kΩ",sort:null});
    expect(resolveSpecColumnValue(base,d,false)).toBeNull();
  });
});

it("recovers legacy Japanese keys without labels and rated-voltage synonyms without guessing a value",()=>{
  const p={...base,categoryId:2,attributes:[{key:"パッケージ",value:"1608"},{key:"耐圧",value:"50V"},{key:"静電容量",value:"0.1uF"},{key:"材質",value:"セラミック"}]};
  expect(resolveSpecColumnValue(p,def,true)?.display).toBe("1608");
  expect(resolveSpecColumnValue(p,{...def,key:"voltage",label:"定格電圧"},true)?.display).toBe("50V");
  expect(resolveSpecColumnValue(p,{...def,key:"capacitance",label:"静電容量"},true)?.display).toBe("0.1uF");
  expect(resolveSpecColumnValue(p,{...def,key:"material",label:"材質"},true)?.display).toBe("セラミック");
  expect(resolveSpecColumnValue(p,{...def,key:"supply_voltage",label:"電源電圧"},true)).toBeNull();
  expect(resolveSpecColumnValue({...p,attributes:[{key:"package",value:"0603"}]},def,true)?.display).toBe("0603");
  expect(resolveSpecColumnValue({...p,attributes:[{key:"パッケージ",value:"1608"},{key:"other",label:"パッケージ",value:"2012"}]},def,true)).toBeNull();
});
