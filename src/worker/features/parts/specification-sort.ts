import { baseUnitSql, engineeringSql } from "./engineering-sql";
import type { PartListFilters } from "./parts.repository";
import { SPEC_IDENTITIES } from "@shared/specification-identity";

// Expressions are generated only from constant vocabulary and fixed column
// names; request values remain bound parameters.
const quote = (s:string) => "'" + s.replaceAll("'","''") + "'";
const token = (s:string) => "lower(trim(coalesce("+s+",'')))";
function identity(key:string,label:string):string {
  const k=token(key), l=token(label);
  const terms=(a:readonly string[])=>"("+a.map(quote).join(",")+")";
  const entries=Object.entries(SPEC_IDENTITIES);
  return "(CASE "+entries.map(([id,a])=>{
    const set=terms(a), other=terms(entries.filter(([name])=>name!==id).flatMap(([,v])=>[...v]));
    return "WHEN (("+k+" IN "+set+" AND ("+l+"='' OR "+l+" IN "+set+" OR "+l+"="+k+")) OR ("+l+" IN "+set+" AND "+k+" NOT IN "+other+")) THEN "+quote(id);
  }).join(" ")+" END)";
}
function rank(key:string,label:string):string{
  const equalKey=key+"=t.key AND (p.category_id=t.category_id OR "+token(label)+"='' OR "+label+"=t.label)";
  const sameIdentity=identity(key,label)+"="+identity("t.key","t.label");
  const sameLabel=label+"=t.label OR ("+token(label)+"='' AND "+key+"=t.label)";
  return "(CASE WHEN "+equalKey+" THEN 0 WHEN "+sameIdentity+" THEN 1 WHEN "+sameLabel+" THEN 2 END)";
}

export function specificationSort(filters: PartListFilters): { prefix: string; join: string; order: string; params: (string | number)[] } | null {
  const sort = filters.sort ?? "";
  const mixed = /^mixed_attr_(\d+)$/.exec(sort);
  const key = sort.startsWith("attr_") ? sort.slice(5) : "";
  if (!filters.categoryId || (!mixed && !key)) return null;
  const value = mixed ? Number(mixed[1]) : key;
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  const prefix = `WITH target AS (
    SELECT id, category_id, key, label, data_type, unit FROM attribute_definitions
    WHERE category_id=? AND ${mixed ? "id" : "key"}=?
  ), candidates AS (
    SELECT v.part_id, ${baseUnitSql} AS base_unit, t.data_type, t.unit AS target_unit, v.unit,
      p.category_id<>t.category_id AS cross_category,
      COALESCE(NULLIF(trim(v.value_text),''), CAST(v.value_number AS TEXT), NULLIF(trim(v.display_value),'')) AS raw,
      v.value_number AS number_value,
      CASE WHEN v.attribute_definition_id=t.id THEN 0 ELSE 1+${rank("a.key","a.label")} END AS priority
    FROM part_attribute_values v JOIN attribute_definitions a ON a.id=v.attribute_definition_id
    JOIN parts p ON p.id=v.part_id JOIN categories c ON c.id=p.category_id CROSS JOIN target t
    WHERE (p.category_id=t.category_id OR c.parent_id=t.category_id)
      AND a.category_id=p.category_id
      AND (v.attribute_definition_id=t.id OR ${rank("a.key","a.label")} IS NOT NULL)
      AND (NULLIF(trim(v.display_value),'') IS NOT NULL OR NULLIF(trim(v.value_text),'') IS NOT NULL OR v.value_number IS NOT NULL)
    UNION ALL
    SELECT a.part_id, ${baseUnitSql}, t.data_type, t.unit, a.unit, p.category_id<>t.category_id,
      NULLIF(trim(a.value),''), NULL,
      4+${rank("a.key","a.label")}
    FROM part_attributes a JOIN parts p ON p.id=a.part_id JOIN categories c ON c.id=p.category_id CROSS JOIN target t
    WHERE (p.category_id=t.category_id OR c.parent_id=t.category_id)
      AND ${rank("a.key","a.label")} IS NOT NULL
      AND NULLIF(trim(a.value),'') IS NOT NULL
  ), ranked AS (
    SELECT *, DENSE_RANK() OVER(PARTITION BY part_id ORDER BY priority) AS rank,
      COUNT(*) OVER(PARTITION BY part_id,priority) AS matches FROM candidates
  ), spec_sort AS (
    SELECT part_id, CASE WHEN base_unit IS NOT NULL THEN ${engineeringSql}
      WHEN data_type='number' THEN
      CASE WHEN cross_category AND coalesce(unit,'')<>coalesce(target_unit,'') THEN NULL
        ELSE coalesce(number_value, CASE WHEN json_valid(raw) THEN
          CASE WHEN json_type(raw) IN ('integer','real') THEN CAST(raw AS REAL) END END) END
      ELSE raw END AS sort_value
    FROM ranked WHERE rank=1 AND matches=1
  ) `;
  return {prefix,join:"LEFT JOIN spec_sort ss ON ss.part_id=p.id",order:`(ss.sort_value IS NULL) ASC, ss.sort_value COLLATE NOCASE ${direction}, p.id DESC`,params:[filters.categoryId,value]};
}
