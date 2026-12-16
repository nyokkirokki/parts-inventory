import {expect,it} from "vitest";
import {readPartAttributes} from "../../src/shared/part-attributes";
it("keeps legacy-only attributes and prefers typed values without losing zero",()=>{
  const result=readPartAttributes({attributes:[{key:"x",value:"old"},{key:"legacy",value:"keep"}],attributeValues:[{id:1,partId:1,attributeDefinitionId:1,key:"x",label:"X",valueNumber:0,unit:"V"}]});
  expect(result).toEqual([{key:"x",label:"X",value:"0",unit:"V"},{key:"legacy",value:"keep"}]);
});
