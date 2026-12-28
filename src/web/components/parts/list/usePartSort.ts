import { useMemo } from "react";
import type { PartSummary } from "@shared/types";
import type { ColumnDefinition } from "./usePartColumns";

export type SortDirection = "asc" | "desc";
export type SortState = {
  key: string | null;
  direction: SortDirection | null;
};
// サーバー側で全体ソートをサポートする列。これ以外（attr_xxx 等）のみクライアント側で補助ソートする。
const SERVER_SORT_KEYS = new Set([
  "modelNumber",
  "name",
  "manufacturer",
  "categoryName",
  "status",
  "stockQuantity",
  "location",
  "price",
  "footprint",
  "lowStockThreshold",
  "createdAt",
  "updatedAt",
]);
function toFiniteNumber(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = String(value).trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function useSortedParts(parts: PartSummary[], columns: ColumnDefinition[], sortState: SortState, selectedCategoryId: string | null) {
  return useMemo(() => {
    if (!sortState.key || !sortState.direction) return parts;
    // サーバーが全体ソート済みの列はサーバー順をそのまま信頼する。
    if (SERVER_SORT_KEYS.has(sortState.key) || (selectedCategoryId && /^(?:mixed_)?attr_/.test(sortState.key))) return parts;
    const column = columns.find((item) => item.key === sortState.key);
    if (!column) return parts;

    const collator = new Intl.Collator("ja-JP", { numeric: true, sensitivity: "base" });
    return [...parts].sort((a, b) => {
      const left = column.sortValue(a);
      const right = column.sortValue(b);
      let result = 0;
      // Keep genuinely missing specification values last in either direction.
      if (/^(?:mixed_)?attr_/.test(column.key)) {
        const missing = (v: unknown) => v == null || v === "";
        if (missing(left) || missing(right)) return Number(missing(left)) - Number(missing(right));
      }

      if (column.type === "number") {
        result = Number(left ?? 0) - Number(right ?? 0);
      } else if (column.type === "date") {
        result = new Date(String(left ?? "")).getTime() - new Date(String(right ?? "")).getTime();
      } else {
        // 文字列列でも、両辺が数値なら数値として比較する（"0.25" < "0.9" を正しく扱う）。
        // Intl.Collator({numeric:true}) は小数を誤って整数列扱いするため、数値判定を優先する。
        const leftNum = toFiniteNumber(left);
        const rightNum = toFiniteNumber(right);
        if (leftNum !== null && rightNum !== null) {
          result = leftNum - rightNum;
        } else {
          result = collator.compare(String(left ?? ""), String(right ?? ""));
        }
      }

      return sortState.direction === "asc" ? result : -result;
    });
  }, [columns, parts, sortState, selectedCategoryId]);
}
