import { engineeringValue, quantity } from "@shared/engineering";
import type { AttributeDefinition, PartSummary } from "@shared/types";
import { specificationMatchRank } from "@shared/specification-identity";

type SpecValue = { display: string; sort: string | number | null };
function text(value: unknown): string | null {
  return value == null || String(value).trim() === "" ? null : String(value);
}
function numeric(value: unknown): number | null {
  const raw = text(value);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
function best<T>(values: T[], rank: (value:T)=>number|null): {value:T|null; ambiguous:boolean} {
  let priority = Infinity, candidates:T[]=[];
  for(const value of values){
    const r=rank(value);
    if(r===null || r>priority)continue;
    if(r<priority){priority=r;candidates=[];}
    candidates.push(value);
  }
  return {value:candidates.length===1?candidates[0]:null,ambiguous:candidates.length>1};
}
export function resolveSpecColumnValue(part: PartSummary, definition: AttributeDefinition, mixed: boolean): SpecValue | null {
  const electrical = quantity(definition.key);
  const cross = part.categoryId !== definition.categoryId;
  if (cross && !mixed) return null;
  const typed = best((part.attributeValues ?? []).filter(v => text(v.displayValue)!==null || text(v.valueText)!==null || text(v.valueNumber)!==null),
    v => v.attributeDefinitionId===definition.id ? -1 : specificationMatchRank(definition,v,cross));
  if(typed.ambiguous)return null;
  if(typed.value){
    const v=typed.value, raw=text(v.valueText)??text(v.valueNumber);
    const display=text(v.displayValue)??(raw===null?null:raw+(v.unit??""));
    if(display!==null){
      const compatibleUnit=!cross||(v.unit??"")===(definition.unit??"");
      if(electrical) return {display,sort:engineeringValue(definition.key,raw ?? display,v.unit)};
      return {display,sort:definition.dataType==="number"?(compatibleUnit?(numeric(v.valueNumber)??numeric(raw)):null):(raw??display)};
    }
  }
  const legacy=best((part.attributes??[]).filter(v=>text(v.value)!==null),v=>specificationMatchRank(definition,v,cross));
  if(!legacy.value || legacy.ambiguous)return null;
  const v=legacy.value, raw=text(v.value)!;
  const compatibleUnit=!cross||(v.unit??"")===(definition.unit??"");
  if(electrical) return {display:raw+(v.unit??""),sort:engineeringValue(definition.key,raw,v.unit)};
  return {display:raw+(v.unit??""),sort:definition.dataType==="number"?(compatibleUnit?numeric(raw):null):raw};
}
