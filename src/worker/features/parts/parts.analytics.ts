import type { PartsAnalytics } from "@shared/types";
import { aggregateJoins, buildWhereClause, type PartListFilters } from "./parts.filters";

export type Totals = PartsAnalytics["totals"];

export const totalsSql = `COUNT(*) AS count, COUNT(p.price) AS valuedCount,
  COALESCE(SUM(p.price * p.stock_quantity), 0) AS totalValue,
  COALESCE(SUM(p.stock_quantity), 0) AS totalStock`;

// Keep page columns and stock-health breakdowns out of the totals response.
export function pickTotals(row: Totals | null): Totals {
  const { count = 0, valuedCount = 0, totalValue = 0, totalStock = 0 } = row ?? {};
  return { count, valuedCount, totalValue, totalStock };
}

export async function getStats(db: D1Database, filters: PartListFilters): Promise<Totals> {
  const { where, params } = buildWhereClause(filters);
  const row = await db.prepare(`
    SELECT ${totalsSql} FROM parts p ${aggregateJoins(filters)} WHERE ${where}
  `).bind(...params).first<Totals>();
  return pickTotals(row);
}

export async function getAnalytics(db: D1Database, filters: PartListFilters): Promise<PartsAnalytics> {
  const { where, params } = buildWhereClause(filters);
  const from = `FROM parts p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN categories parent ON parent.id = c.parent_id
     LEFT JOIN locations l ON l.id = p.location_id
     LEFT JOIN part_statuses s ON s.id = p.status_id
     WHERE ${where}`;

  const [totalsRow, byCategory, byStatus, byManufacturer, byLocation, topValueParts, monthly, yearly] = await Promise.all([
    db
      .prepare(
        `SELECT ${totalsSql},
           COALESCE(SUM(CASE WHEN p.stock_quantity = 0 THEN 1 ELSE 0 END), 0) AS out_cnt,
           COALESCE(SUM(CASE WHEN p.stock_quantity > 0 AND p.low_stock_threshold > 0 AND p.stock_quantity <= p.low_stock_threshold THEN 1 ELSE 0 END), 0) AS low_cnt,
           COALESCE(SUM(CASE WHEN p.stock_quantity > 0 AND NOT (p.low_stock_threshold > 0 AND p.stock_quantity <= p.low_stock_threshold) THEN 1 ELSE 0 END), 0) AS healthy_cnt
         ${from}`,
      )
      .bind(...params)
      .first<Totals & { out_cnt: number; low_cnt: number; healthy_cnt: number }>(),
    db
      .prepare(
        `SELECT c.name AS name, COUNT(*) AS cnt,
           COALESCE(SUM(p.stock_quantity), 0) AS stock,
           COALESCE(SUM(CASE WHEN p.price IS NOT NULL THEN p.price * p.stock_quantity ELSE 0 END), 0) AS value
         ${from}
         GROUP BY c.id, c.name
         ORDER BY cnt DESC`,
      )
      .bind(...params)
      .all<{ name: string; cnt: number; stock: number; value: number }>(),
    db
      .prepare(
        `SELECT s.id AS id,
           COALESCE(s.name, '(未設定)') AS name,
           COALESCE(s.color, '#94a3b8') AS color,
           COUNT(*) AS cnt,
           COALESCE(SUM(p.stock_quantity), 0) AS stock,
           COALESCE(SUM(CASE WHEN p.price IS NOT NULL THEN p.price * p.stock_quantity ELSE 0 END), 0) AS value
         ${from}
         GROUP BY s.id, s.name, s.color
         ORDER BY cnt DESC, name COLLATE NOCASE`,
      )
      .bind(...params)
      .all<{ id: number | null; name: string; color: string; cnt: number; stock: number; value: number }>(),
    db
      .prepare(
        // GROUP BY は実列を優先解決するため別名 name(p/c/l.name と衝突)は使わず式で集計する。
        `SELECT COALESCE(NULLIF(TRIM(p.manufacturer), ''), '(未設定)') AS name, COUNT(*) AS cnt
         ${from}
         GROUP BY COALESCE(NULLIF(TRIM(p.manufacturer), ''), '(未設定)')
         ORDER BY cnt DESC, name COLLATE NOCASE
         LIMIT 12`,
      )
      .bind(...params)
      .all<{ name: string; cnt: number }>(),
    db
      .prepare(
        `SELECT COALESCE(l.name, '(未設定)') AS name, COUNT(*) AS cnt
         ${from}
         GROUP BY l.name
         ORDER BY cnt DESC, name COLLATE NOCASE
         LIMIT 12`,
      )
      .bind(...params)
      .all<{ name: string; cnt: number }>(),
    db
      .prepare(
        `SELECT p.id AS id, p.model_number AS model_number, p.price AS price, p.stock_quantity AS stock,
           (p.price * p.stock_quantity) AS value
         ${from} AND p.price IS NOT NULL AND p.stock_quantity > 0
         ORDER BY value DESC, p.id DESC
         LIMIT 10`,
      )
      .bind(...params)
      .all<{ id: number; model_number: string; price: number; stock: number; value: number }>(),
    db
      .prepare(
        `SELECT strftime('%Y-%m', p.created_at) AS month, COUNT(*) AS cnt
         ${from}
         GROUP BY month
         ORDER BY month ASC`,
      )
      .bind(...params)
      .all<{ month: string; cnt: number }>(),
    db
      .prepare(
        `SELECT strftime('%Y', p.created_at) AS year, COUNT(*) AS cnt
         ${from}
         GROUP BY year
         ORDER BY year DESC
         LIMIT 12`,
      )
      .bind(...params)
      .all<{ year: string; cnt: number }>(),
  ]);

  return {
    totals: pickTotals(totalsRow),
    byCategory: byCategory.results.map((r) => ({ name: r.name, count: r.cnt, stock: r.stock, value: r.value })),
    byStatus: byStatus.results.map((r) => ({ id: r.id, name: r.name, color: r.color, count: r.cnt, stock: r.stock, value: r.value })),
    byManufacturer: byManufacturer.results.map((r) => ({ name: r.name, count: r.cnt })),
    byLocation: byLocation.results.map((r) => ({ name: r.name, count: r.cnt })),
    topValueParts: topValueParts.results.map((r) => ({ id: r.id, modelNumber: r.model_number, price: r.price, stock: r.stock, value: r.value })),
    stockHealth: { healthy: totalsRow?.healthy_cnt ?? 0, low: totalsRow?.low_cnt ?? 0, out: totalsRow?.out_cnt ?? 0 },
    monthlyAdditions: monthly.results.map((r) => ({ month: r.month, count: r.cnt })),
    yearlyAdditions: yearly.results.map((r) => ({ year: r.year, count: r.cnt })).reverse(),
  };
}
