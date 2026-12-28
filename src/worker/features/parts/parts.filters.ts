import { engineeringValue, quantity } from "@shared/engineering";
import { engineeringSql } from "./engineering-sql";

export type PartListFilters = {
  keyword?: string;
  categoryId?: number;
  categorySlug?: string;
  tagIds?: number[];
  caseNumber?: string;
  manufacturer?: string;
  footprint?: string;
  locationId?: number;
  statusId?: number;
  archived?: "active" | "archived" | "all";
  stockStatus?: "all" | "in_stock" | "out_of_stock" | "low_stock";
  sort?: string;
  direction?: "asc" | "desc";
  page?: number;
  pageSize?: number;
  attrs?: string;
};

export type D1BindValue = string | number | null;
type AttributeFilterOperator = "eq" | "contains" | "gte" | "gt" | "lte" | "lt";
type AttributeFilterValue = string | number | { op?: unknown; val?: unknown };

const numericAttributeOperators = {
  gte: ">=",
  gt: ">",
  lte: "<=",
  lt: "<",
} satisfies Record<Exclude<AttributeFilterOperator, "eq" | "contains">, string>;

function parseAttributeFilters(raw: string): Record<string, AttributeFilterValue> | null {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, AttributeFilterValue>;
}

function normalizeAttributeFilter(raw: AttributeFilterValue): { op: AttributeFilterOperator; val: string } {
  if (raw && typeof raw === "object" && "op" in raw) {
    const op = typeof raw.op === "string" ? raw.op : "eq";
    const val = raw.val === undefined || raw.val === null ? "" : String(raw.val);
    if (op === "contains" || op === "gte" || op === "gt" || op === "lte" || op === "lt") return { op, val };
    return { op: "eq", val };
  }
  return { op: "eq", val: String(raw) };
}

export function buildWhereClause(filters: PartListFilters): { where: string; params: D1BindValue[] } {
  const params: D1BindValue[] = [];
  const conditions = ["1 = 1"];

  if (filters.keyword) {
    conditions.push(
      `(p.model_number LIKE ? OR p.search_text LIKE ? OR l.name LIKE ?
        OR (COALESCE(parent.name || ' / ', '') || c.name) LIKE ?
        OR EXISTS (SELECT 1 FROM part_attributes pa WHERE pa.part_id = p.id AND (pa.key LIKE ? OR pa.label LIKE ? OR pa.value LIKE ? OR pa.unit LIKE ?))
        OR EXISTS (SELECT 1 FROM part_attribute_values pav JOIN attribute_definitions ad ON ad.id = pav.attribute_definition_id WHERE pav.part_id = p.id AND (ad.key LIKE ? OR ad.label LIKE ? OR pav.value_text LIKE ? OR pav.display_value LIKE ?))
      )`,
    );
    const keyword = `%${filters.keyword.toLowerCase()}%`;
    params.push(...Array<string>(12).fill(keyword));
  }

  if (filters.categoryId) {
    conditions.push("p.category_id IN (SELECT ? UNION ALL SELECT id FROM categories WHERE parent_id = ?)");
    params.push(filters.categoryId, filters.categoryId);
  }
  if (filters.categorySlug) {
    conditions.push("(c.slug = ? OR c.parent_id IN (SELECT id FROM categories WHERE slug = ?))");
    params.push(filters.categorySlug, filters.categorySlug);
  }
  if (filters.caseNumber) {
    conditions.push("p.case_number = ?");
    params.push(filters.caseNumber);
  }
  if (filters.manufacturer) {
    conditions.push("p.manufacturer = ?");
    params.push(filters.manufacturer);
  }
  if (filters.footprint) {
    conditions.push("p.footprint = ?");
    params.push(filters.footprint);
  }
  if (filters.locationId) {
    conditions.push("p.location_id = ?");
    params.push(filters.locationId);
  }
  if (filters.statusId) {
    conditions.push("p.status_id = ?");
    params.push(filters.statusId);
  }
  if (filters.archived === "archived") conditions.push("p.archived_at IS NOT NULL");
  else if (filters.archived !== "all") conditions.push("p.archived_at IS NULL");

  if (filters.stockStatus === "in_stock") conditions.push("p.stock_quantity > 0");
  if (filters.stockStatus === "out_of_stock") conditions.push("p.stock_quantity = 0");
  if (filters.stockStatus === "low_stock") {
    conditions.push("p.stock_quantity <= p.low_stock_threshold AND p.low_stock_threshold > 0");
  }

  for (const tagId of filters.tagIds ?? []) {
    conditions.push("EXISTS (SELECT 1 FROM part_tags pt WHERE pt.part_id = p.id AND pt.tag_id = ?)");
    params.push(tagId);
  }

  if (filters.attrs) {
    try {
      const attrs = parseAttributeFilters(filters.attrs);
      if (!attrs) return { where: conditions.join(" AND "), params };
      for (const [key, raw] of Object.entries(attrs)) {
        const { op, val } = normalizeAttributeFilter(raw);
        const spec = quantity(key);
        if (spec) {
          const threshold = engineeringValue(key, val);
          // Prefer the exact key over a legacy alias. For the same key the
          // typed value wins, just as in the edit form and list column.
          // LIKE folds ASCII case, which conflates mega and milli. Include
          // the unit so 1 + mΩ matches the same literal as 1m + Ω.
          const comparison = op === "contains" ? "instr(raw || coalesce(unit,''), ?) > 0" :
            threshold !== null ? engineeringSql + (op === "eq" ? "=" : numericAttributeOperators[op]) + " ?" :
            op === "eq" ? "raw = ?" : "0";
          conditions.push(`EXISTS (
            SELECT 1 FROM (
              SELECT *, ? AS base_unit FROM (
                SELECT ad.key AS attr_key, coalesce(nullif(trim(pav.value_text),''),cast(pav.value_number AS TEXT),pav.display_value) AS raw,
                  pav.unit AS unit, 0 AS priority
                FROM part_attribute_values pav JOIN attribute_definitions ad ON ad.id=pav.attribute_definition_id
                WHERE pav.part_id=p.id AND ad.category_id=p.category_id
                UNION ALL
                SELECT pa.key, trim(pa.value), pa.unit, 1 FROM part_attributes pa WHERE pa.part_id=p.id
              ) WHERE lower(trim(attr_key)) IN (${spec.keys.map(() => "?").join(",")}) AND nullif(raw,'') IS NOT NULL
              ORDER BY (attr_key=?) DESC, priority LIMIT 1
            ) WHERE ${comparison}
          )`);
          params.push(spec.base, ...spec.keys, key);
          if (comparison !== "0") params.push(op === "contains" ? val : threshold ?? val);
          continue;
        }
        const numVal = Number(val);
        const isNumeric = val.trim() !== "" && Number.isFinite(numVal);

        const condition = op === "contains" ? "v.raw LIKE ?" :
          isNumeric && op in numericAttributeOperators ? "v.numeric " + numericAttributeOperators[op as keyof typeof numericAttributeOperators] + " ?" :
          "(v.raw = ? OR v.numeric = ?)";
        conditions.push(`EXISTS (
          SELECT 1 FROM (
            SELECT ad.key, pav.value_text AS raw, pav.value_number AS numeric
            FROM part_attribute_values pav JOIN attribute_definitions ad ON ad.id=pav.attribute_definition_id
            WHERE pav.part_id=p.id AND ad.category_id=p.category_id
            UNION ALL
            SELECT pa.key, pa.value, CASE WHEN json_valid(trim(pa.value)) THEN
              CASE WHEN json_type(trim(pa.value)) IN ('integer','real') THEN CAST(pa.value AS REAL) END END
            FROM part_attributes pa WHERE pa.part_id=p.id AND NOT EXISTS (
              SELECT 1 FROM part_attribute_values pv JOIN attribute_definitions ad ON ad.id=pv.attribute_definition_id
              WHERE pv.part_id=p.id AND ad.category_id=p.category_id AND ad.key=pa.key
            )
          ) v WHERE v.key=? AND ${condition}
        )`);
        params.push(key);
        if (op === "contains") params.push("%" + val + "%");
        else if (isNumeric && op in numericAttributeOperators) params.push(numVal);
        else params.push(String(val), isNumeric ? numVal : null);
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  return { where: conditions.join(" AND "), params };
}

// list() と listAll() で共通の ORDER BY 句を組み立てる。
// filters.sort 指定時はその列、未指定時はデフォルトのステータスグルーピング順。
export function buildOrderBy(filters: PartListFilters): string {
  // 列ごとのSQL式（複数式の列は安定したソートのため順に適用）。direction は各式に付与する。
  const sortColumns: Record<string, string[]> = {
    modelNumber: ["p.model_number COLLATE NOCASE"],
    manufacturer: ["p.manufacturer COLLATE NOCASE"],
    categoryName: ["(COALESCE(parent.name || ' / ', '') || c.name) COLLATE NOCASE"],
    status: ["(s.id IS NULL)", "s.sort_order", "s.name COLLATE NOCASE"],
    stockQuantity: ["p.stock_quantity"],
    location: ["l.name COLLATE NOCASE", "p.case_number COLLATE NOCASE"],
    price: ["p.price"],
    footprint: ["p.footprint COLLATE NOCASE"],
    lowStockThreshold: ["p.low_stock_threshold"],
    createdAt: ["p.created_at"],
    updatedAt: ["p.updated_at"],
    // 後方互換
    name: ["p.name COLLATE NOCASE"],
    category: ["c.name COLLATE NOCASE"],
  };
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  // Default list order groups by status display order, then sorts parts by name within each status.
  // Parts without a status are grouped at the end. Explicit sort still uses the selected column(s).
  return filters.sort
    ? `${(Object.hasOwn(sortColumns, filters.sort) ? sortColumns[filters.sort] : ["p.updated_at"]).map((c) => `${c} ${direction}`).join(", ")}, p.id DESC`
    : `(s.id IS NULL), s.sort_order ASC, s.name COLLATE NOCASE ASC, p.name COLLATE NOCASE ASC, p.model_number COLLATE NOCASE ASC, p.id DESC`;
}

// Count/stats do not project display fields. Only keyword search references
// the optional parent/location joins; retain the inner category join to
// preserve the same row set as the list even if legacy data has orphan rows.
export function aggregateJoins(filters: PartListFilters): string {
  return `JOIN categories c ON c.id = p.category_id${filters.keyword ? `
       LEFT JOIN categories parent ON parent.id = c.parent_id
       LEFT JOIN locations l ON l.id = p.location_id` : ""}`;
}
