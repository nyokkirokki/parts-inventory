import type { PartsOverview, PartSummary, PartAttribute, PartAttributeValue, Tag } from "@shared/types";
import type { DbPartRow, DbPartAttributeRow, DbPartAttributeValueRow, DbTagRow } from "../../types";
import { mapAttribute, mapTag, mapPart, mapPartAttributeValue } from "../../utils";
import { aggregateJoins, buildWhereClause, buildOrderBy, type PartListFilters } from "./parts.filters";
import { getStats, pickTotals, totalsSql, type Totals } from "./parts.analytics";
import { specificationSort } from "./specification-sort";

function pageBounds(filters: PartListFilters) {
  const size = Math.min(Math.max(filters.pageSize ?? 50, 1), 200);
  return { size, offset: (Math.max(filters.page ?? 1, 1) - 1) * size };
}

export async function listWithOverview(db: D1Database, filters: PartListFilters) {
  const { where, params } = buildWhereClause(filters);
  // With simple predicates, the recent index can stop at five matches.
  // Use the totals query in place of a separate count for the page.
  if (!filters.keyword && !filters.attrs && !filters.tagIds?.length) {
    const [stats, recent, items] = await Promise.all([
      getStats(db, filters),
      db.prepare(`SELECT p.id, p.model_number AS modelNumber, p.updated_at AS updatedAt
        FROM parts p ${aggregateJoins(filters)}
        WHERE ${where} ORDER BY p.updated_at DESC, p.id DESC LIMIT 5`)
        .bind(...params).all<PartsOverview["recent"][number]>(),
      selectParts(db, filters, { where, params }, "page"),
    ]);
    return { items, total: stats.count, overview: { stats, recent: recent.results } };
  }

  // Evaluate keyword/attribute predicates once, including for empty pages.
  // Only hydrate the requested page, while totals and recent span all matches.
  const spec = specificationSort(filters);
  const { size, offset } = pageBounds(filters);
  const { results } = await db.prepare(`
    ${spec ? spec.prefix + "," : "WITH"} summary AS MATERIALIZED (
      SELECT ${totalsSql},
             json_group_array(p.id ORDER BY ${spec?.order ?? buildOrderBy(filters)}) AS ordered_ids,
             json_group_array(p.id ORDER BY p.updated_at DESC, p.id DESC) AS recent_ids
      FROM parts p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN categories parent ON parent.id = c.parent_id
      LEFT JOIN locations l ON l.id = p.location_id
      LEFT JOIN part_statuses s ON s.id = p.status_id
      ${spec?.join ?? ""}
      WHERE ${where}
    ), page AS (
      SELECT j.key AS pos, j.value AS id FROM summary, json_each(summary.ordered_ids) j
      LIMIT ? OFFSET ?
    ), overview AS MATERIALIZED (
      SELECT count, valuedCount, totalValue, totalStock,
             (SELECT json_group_array(json_object('id', r.id, 'modelNumber', r.model_number, 'updatedAt', r.updated_at) ORDER BY newest.key)
              FROM (SELECT key, value FROM json_each(summary.recent_ids) LIMIT 5) newest
              JOIN parts r ON r.id = newest.value) AS recent
      FROM summary
    )
    SELECT p.*, c.name AS category_name, parent.name AS category_parent_name, c.slug AS category_slug,
           l.name AS location_name, l.code AS location_code, s.name AS status_name, s.slug AS status_slug,
           s.color AS status_color, overview.*
    FROM overview
    LEFT JOIN page m ON TRUE
    LEFT JOIN parts p ON p.id = m.id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN categories parent ON parent.id = c.parent_id
    LEFT JOIN locations l ON l.id = p.location_id
    LEFT JOIN part_statuses s ON s.id = p.status_id
    ORDER BY m.pos
  `).bind(...(spec?.params ?? []), ...params, size, offset).all<DbPartRow & Totals & { recent: string }>();
  const row = results[0];
  return {
    items: await hydrateParts(db, results.filter(item => item.id != null)),
    total: row.count,
    overview: {
      stats: pickTotals(row),
      recent: JSON.parse(row.recent) as PartsOverview["recent"],
    },
  };
}

export async function list(db: D1Database, filters: PartListFilters): Promise<{ items: PartSummary[]; total: number }> {
  const { where, params } = buildWhereClause(filters);

  const countRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM parts p
       ${aggregateJoins(filters)}
       WHERE ${where}`,
    )
    .bind(...params)
    .first<{ cnt: number }>();
  const total = countRow?.cnt ?? 0;

  return { items: total ? await selectParts(db, filters, { where, params }, "page") : [], total };
}

export function listAll(db: D1Database, filters: PartListFilters) {
  return selectParts(db, filters, buildWhereClause(filters), "all");
}

// Export keeps the same predicates and order as the list, without pagination.
async function selectParts(
  db: D1Database,
  filters: PartListFilters,
  { where, params }: ReturnType<typeof buildWhereClause>,
  scope: "page" | "all",
) {
  const spec = specificationSort(filters);
  const orderBy = spec?.order ?? buildOrderBy(filters);
  const bindings = [...(spec?.params ?? []), ...params];
  if (scope === "page") {
    const { size, offset } = pageBounds(filters);
    bindings.push(size, offset);
  }
  const { results } = await db
    .prepare(
      `${spec?.prefix ?? ""}SELECT p.*, c.name AS category_name, parent.name AS category_parent_name, c.slug AS category_slug, l.name AS location_name, l.code AS location_code,
              s.name AS status_name, s.slug AS status_slug, s.color AS status_color
       FROM parts p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN categories parent ON parent.id = c.parent_id
       LEFT JOIN locations l ON l.id = p.location_id
       LEFT JOIN part_statuses s ON s.id = p.status_id
       ${spec?.join ?? ""}
       WHERE ${where}
       ORDER BY ${orderBy}
       ${scope === "page" ? "LIMIT ? OFFSET ?" : ""}`,
    )
    .bind(...bindings)
    .all<DbPartRow>();

  return hydrateParts(db, results);
}

export async function hydrateParts(db: D1Database, rows: DbPartRow[]): Promise<PartSummary[]> {
  const parts: PartSummary[] = [];
  for (let offset = 0; offset < rows.length; offset += 80) {
    const group = rows.slice(offset, offset + 80);
    const ids = group.map((r) => r.id);
    const marks = ids.map(() => "?").join(", ");
    const [attributesResult, tagsResult, valuesResult] = await Promise.all([
      db.prepare("SELECT * FROM part_attributes WHERE part_id IN (" + marks + ") ORDER BY id")
        .bind(...ids).all<DbPartAttributeRow>(),
      db.prepare("SELECT pt.part_id AS bound_part_id, t.* FROM tags t JOIN part_tags pt ON pt.tag_id = t.id WHERE pt.part_id IN (" + marks + ") ORDER BY t.name COLLATE NOCASE")
        .bind(...ids).all<DbTagRow & { bound_part_id: number }>(),
      db.prepare("SELECT pav.*, ad.key, ad.label FROM part_attribute_values pav JOIN attribute_definitions ad ON ad.id = pav.attribute_definition_id WHERE pav.part_id IN (" + marks + ") ORDER BY ad.sort_order")
        .bind(...ids).all<DbPartAttributeValueRow>(),
    ]);
    const attributes = new Map<number, PartAttribute[]>();
    const tags = new Map<number, Tag[]>();
    const values = new Map<number, PartAttributeValue[]>();
    for (const row of attributesResult.results) {
      const group = attributes.get(row.part_id) ?? [];
      group.push(mapAttribute(row));
      attributes.set(row.part_id, group);
    }
    for (const row of tagsResult.results) {
      const group = tags.get(row.bound_part_id) ?? [];
      group.push(mapTag(row));
      tags.set(row.bound_part_id, group);
    }
    for (const row of valuesResult.results) {
      const group = values.get(row.part_id) ?? [];
      group.push(mapPartAttributeValue(row));
      values.set(row.part_id, group);
    }
    for (const row of group) {
      parts.push(mapPart(row, attributes.get(row.id) ?? [], tags.get(row.id) ?? [], values.get(row.id) ?? []));
    }
  }
  return parts;
}
