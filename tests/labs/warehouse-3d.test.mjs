import test from "node:test";
import assert from "node:assert/strict";
import {groupParts,matches,project} from "../../public/labs/warehouse-3d/model.js";
test("groups distinct locations and cases, retains unassigned",()=>{const p=[{id:1,locationId:1,locationName:"A",caseNumber:"1"},{id:2,locationId:1,locationName:"A",caseNumber:"1"},{id:3,locationId:2,locationName:"A",caseNumber:"1"},{id:4}];assert.deepEqual(groupParts(p).map(g=>g.parts.length).sort(),[1,1,2]);assert.ok(groupParts(p).some(g=>g.location==="保管場所未設定"));});
test("search and 3D rotation",()=>{assert.ok(matches({modelNumber:"MC34063",categoryParentName:"IC"},"mc34063 ic"));assert.notDeepEqual(project([1,2,3],35,35),project([1,2,3],70,35));});

import { rayBox, blocked, warehouse } from "../../public/labs/warehouse-3d/game.js";
test("ray selection and collision",()=>{const b={pos:[0,0,0],size:[1,1,1]};assert.equal(rayBox([.5,.5,3],[0,0,-1],b),2);assert.equal(rayBox([2,.5,3],[0,0,-1],b),Infinity);assert.equal(blocked(.5,.5,[b]),true);assert.equal(blocked(3,3,[b]),false);});
test("warehouse has selectable boxes and bounded obstacles",()=>{const groups=Array.from({length:18},(_,i)=>({key:String(i)}));const w=warehouse(groups,g=>g.key==="1",null,true);assert.equal(w.obstacles.length,3);assert.equal(w.boxes.filter(b=>b.key==="1"&&b.material===3).length,1);assert.ok(w.boxes.length<250);});
