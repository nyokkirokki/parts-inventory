import type { PartListFilters } from "./parts.repository";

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
    SELECT v.part_id, t.data_type, t.unit AS target_unit, v.unit,
      p.category_id<>t.category_id AS cross_category,
      COALESCE(NULLIF(trim(v.value_text),''), CAST(v.value_number AS TEXT), NULLIF(trim(v.display_value),'')) AS raw,
      v.value_number AS number_value,
      CASE WHEN v.attribute_definition_id=t.id THEN 0 WHEN a.key=t.key THEN 1 ELSE 2 END AS priority
    FROM part_attribute_values v JOIN attribute_definitions a ON a.id=v.attribute_definition_id
    JOIN parts p ON p.id=v.part_id JOIN categories c ON c.id=p.category_id CROSS JOIN target t
    WHERE (p.category_id=t.category_id OR c.parent_id=t.category_id)
      AND a.category_id=p.category_id
      AND (v.attribute_definition_id=t.id OR (p.category_id<>t.category_id AND a.label=t.label))
      AND (NULLIF(trim(v.display_value),'') IS NOT NULL OR NULLIF(trim(v.value_text),'') IS NOT NULL OR v.value_number IS NOT NULL)
    UNION ALL
    SELECT a.part_id, t.data_type, t.unit, a.unit, p.category_id<>t.category_id,
      NULLIF(trim(a.value),''), NULL,
      CASE WHEN a.key=t.key AND (p.category_id=t.category_id OR a.label=t.label) THEN 3 ELSE 4 END
    FROM part_attributes a JOIN parts p ON p.id=a.part_id JOIN categories c ON c.id=p.category_id CROSS JOIN target t
    WHERE (p.category_id=t.category_id OR c.parent_id=t.category_id)
      AND ((a.key=t.key AND (p.category_id=t.category_id OR a.label=t.label)) OR a.label=t.label)
      AND NULLIF(trim(a.value),'') IS NOT NULL
  ), ranked AS (
    SELECT *, DENSE_RANK() OVER(PARTITION BY part_id ORDER BY priority) AS rank,
      COUNT(*) OVER(PARTITION BY part_id,priority) AS matches FROM candidates
  ), spec_sort AS (
    SELECT part_id, CASE WHEN data_type='number' THEN
      CASE WHEN cross_category AND coalesce(unit,'')<>coalesce(target_unit,'') THEN NULL
        ELSE coalesce(number_value, CASE WHEN json_valid(raw) THEN
          CASE WHEN json_type(raw) IN ('integer','real') THEN CAST(raw AS REAL) END END) END
      ELSE raw END AS sort_value
    FROM ranked WHERE rank=1 AND matches=1
  ) `;
  return {prefix,join:"LEFT JOIN spec_sort ss ON ss.part_id=p.id",order:`(ss.sort_value IS NULL) ASC, ss.sort_value COLLATE NOCASE ${direction}, p.id DESC`,params:[filters.categoryId,value]};
}
