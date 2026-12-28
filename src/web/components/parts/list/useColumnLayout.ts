import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { ColumnDefinition } from "./usePartColumns";
import { getColumnOrderScope, getStoredColumnOrder, getStoredHiddenColumns, hasStoredHiddenColumns, removeStoredColumnOrder, setStoredColumnOrder, setStoredHiddenColumns } from "../../../lib/column-order-storage";

// 既定で非表示にする任意列。領域を取らないよう初期は隠し、「列を追加」から出す。
const DEFAULT_HIDDEN_COLUMNS: string[] = [
  "footprint",
  "lowStockThreshold",
  "purchaseUrl",
  "datasheetUrl",
  "memo",
  "tags",
  "createdAt",
  "updatedAt",
];

// Keep column-key lists unique so duplicate keys can never render twice (the
// "duplicated columns" bug) or get persisted to localStorage.
function dedupeKeys<T extends string>(keys: T[]): T[] {
  return [...new Set(keys)];
}

export function useColumnLayout(columns: ColumnDefinition[], selectedCategoryId: string | null, fixedOrder: boolean) {
  const columnOrderScope = useMemo(() => getColumnOrderScope(selectedCategoryId), [selectedCategoryId]);
  const [columnOrder, setColumnOrder] = useState<string[]>(() => dedupeKeys(getStoredColumnOrder(columnOrderScope) ?? []));
  const [hiddenColumns, setHiddenColumns] = useState<string[]>(() =>
    hasStoredHiddenColumns(columnOrderScope) ? getStoredHiddenColumns(columnOrderScope) : selectedCategoryId ? [] : DEFAULT_HIDDEN_COLUMNS,
  );
  const [draggingColumn, setDraggingColumn] = useState<string | null>(null);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const resize = useRef<AbortController | null>(null);
  useEffect(() => () => resize.current?.abort(), [columnOrderScope]);

  const loadedScope = useRef(columnOrderScope);
  useEffect(() => {
    if (loadedScope.current === columnOrderScope) return;
    loadedScope.current = columnOrderScope;
    setDraggingColumn(null);
    setColumnOrder(dedupeKeys(getStoredColumnOrder(columnOrderScope) ?? []));
    setHiddenColumns(
      hasStoredHiddenColumns(columnOrderScope) ? getStoredHiddenColumns(columnOrderScope) : selectedCategoryId ? [] : DEFAULT_HIDDEN_COLUMNS,
    );
  }, [columnOrderScope, selectedCategoryId]);

  const orderedColumns = useMemo(() => {
    const defaultKeys = dedupeKeys(columns.map((column) => column.key));
    const savedKeys = fixedOrder ? [] : columnOrder.filter((key) => defaultKeys.includes(key));
    const missingKeys = defaultKeys.filter((key) => !savedKeys.includes(key));
    const orderedKeys = savedKeys.length === 0 ? defaultKeys : [...savedKeys, ...missingKeys];
    return dedupeKeys(orderedKeys).map((key) => columns.find((column) => column.key === key)!);
  }, [columnOrder, columns, fixedOrder]);
  const visibleColumns = useMemo(
    () => orderedColumns.filter((column) => !hiddenColumns.includes(column.key)),
    [orderedColumns, hiddenColumns],
  );
  const photoColumn = visibleColumns.find(column => column.key === "modelNumber")
    ?? visibleColumns.find(column => column.key !== "actions");
  const mobileDetailColumns = useMemo(
    () => visibleColumns.filter((column) => !["modelNumber", "categoryName", "actions"].includes(column.key)),
    [visibleColumns],
  );

  function saveColumnOrder(keys: string[]) {
    const next = dedupeKeys(keys);
    setColumnOrder(next);
    setStoredColumnOrder(columnOrderScope, next);
  }

  function moveColumn(key: string, direction: -1 | 1) {
    if (fixedOrder) return;
    const keys = orderedColumns.map((column) => column.key);
    const index = keys.indexOf(key);
    if (index < 0) return;
    // 表示中の列だけで並べ替える（間に非表示列があっても見た目どおり動かす）。
    let target = index + direction;
    while (target >= 0 && target < keys.length && hiddenColumns.includes(keys[target])) {
      target += direction;
    }
    if (target < 0 || target >= keys.length) return;
    const reordered = [...keys];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    saveColumnOrder(reordered);
  }

  function handleColumnDrop(event: DragEvent<HTMLTableCellElement>, targetKey: string) {
    event.preventDefault();
    if (fixedOrder || !draggingColumn || draggingColumn === targetKey) return;
    const keys = orderedColumns.map((column) => column.key);
    const from = keys.indexOf(draggingColumn);
    const to = keys.indexOf(targetKey);
    if (from < 0 || to < 0) return;
    const reordered = [...keys];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    saveColumnOrder(reordered);
    setDraggingColumn(null);
  }

  function resetColumnSettings() {
    removeStoredColumnOrder(columnOrderScope);
    const defaults = selectedCategoryId ? [] : DEFAULT_HIDDEN_COLUMNS;
    setStoredHiddenColumns(columnOrderScope, defaults);
    setColumnOrder([]);
    setHiddenColumns(defaults);
    setColumnWidths({});
  }

  function toggleColumnVisibility(key: string) {
    const isHiding = !hiddenColumns.includes(key);
    // 最低1列は残す（全部非表示で表が消えるのを防ぐ）。実在する表示列で判定する。
    if (isHiding && visibleColumns.length <= 1) return;
    const next = isHiding ? [...hiddenColumns, key] : hiddenColumns.filter((k) => k !== key);
    setHiddenColumns(next);
    setStoredHiddenColumns(columnOrderScope, next);
  }

  const handleResizeStart = useCallback((key: string, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const th = (event.target as HTMLElement).closest("th");
    if (!th) return;
    resize.current?.abort();
    const controller = new AbortController();
    resize.current = controller;
    const { signal } = controller;
    const startX = event.clientX;
    const startWidth = th.offsetWidth;
    document.addEventListener("mousemove", e => {
      const width = Math.max(60, startWidth + e.clientX - startX);
      setColumnWidths(prev => ({ ...prev, [key]: width }));
    }, { signal });
    document.addEventListener("mouseup", () => controller.abort(), { signal });
  }, []);

  return {
    visibleColumns, orderedColumns, hiddenColumns, fixedOrder, photoColumn, mobileDetailColumns,
    draggingColumn, setDraggingColumn, columnWidths, moveColumn, handleColumnDrop, handleResizeStart,
    resetColumnSettings, toggleColumnVisibility,
  };
}

export type ColumnLayout = ReturnType<typeof useColumnLayout>;
