import test from "node:test";
import assert from "node:assert/strict";
import {groupParts,matches,project} from "../../public/labs/warehouse-3d/model.js";
test("groups distinct locations and cases, retains unassigned",()=>{const p=[{id:1,locationId:1,locationName:"A",caseNumber:"1"},{id:2,locationId:1,locationName:"A",caseNumber:"1"},{id:3,locationId:2,locationName:"A",caseNumber:"1"},{id:4}];assert.deepEqual(groupParts(p).map(g=>g.parts.length).sort(),[1,1,2]);assert.ok(groupParts(p).some(g=>g.location==="保管場所未設定"));});
test("search and 3D rotation",()=>{assert.ok(matches({modelNumber:"MC34063",categoryParentName:"IC"},"mc34063 ic"));assert.notDeepEqual(project([1,2,3],35,35),project([1,2,3],70,35));});
