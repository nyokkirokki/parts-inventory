import { isLowStock } from "./isLowStock";
import { Fragment, useMemo, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { PartSummary } from "@shared/types";
import { formatCategoryPath } from "../../../lib/format";
import { PartActions, type PartActionsProps } from "./PartActions";
import type { ColumnLayout } from "./useColumnLayout";
import type { ColumnDefinition } from "./usePartColumns";
import type { SortState } from "./usePartSort";
import { PartThumbnail } from "../PartThumbnail";
import { useAccess } from "../../../lib/access";
import { Skeleton } from "../../ui/Skeleton";

type Props = {
  sortedParts: PartSummary[];
  layout: ColumnLayout;
  actions: PartActionsProps;
  isLoading: boolean;
  selectionDisabled: boolean;
  selectedIds: Set<number>;
  toggleSelect: (id: number) => void;
  toggleSelectAll: () => void;
  sortState: SortState;
  sortByKey: (key: string) => void;
};

const photoGroupSize = 6;

// Match Tailwind md. With no media-query API, CSS still selects the layout.
const desktop = globalThis.matchMedia?.("(min-width: 768px)");
function subscribeLayout(notify: () => void) {
  desktop?.addEventListener("change", notify);
  return () => desktop?.removeEventListener("change", notify);
}
const isDesktop = () => desktop?.matches;

export function PartsListResults({
  sortedParts, layout, actions, isLoading, selectionDisabled, selectedIds, toggleSelect, toggleSelectAll, sortState, sortByKey,
}: Props) {
  const wide = useSyncExternalStore(subscribeLayout, isDesktop);
  const { isAdmin } = useAccess();
  const navigate = useNavigate();
  const { visibleColumns, mobileDetailColumns, photoColumn, columnWidths, fixedOrder, draggingColumn,
    setDraggingColumn, handleColumnDrop, handleResizeStart } = layout;
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // Only the visible mobile card starts a group. Do not fetch an entire page on mount.
  const mobilePhotos = useMemo(() => {
    const groups: string[][] = [];
    sortedParts.forEach((part, i) => {
      const group = groups[Math.floor(i / photoGroupSize)] ??= [];
      if (part.thumbnailVersion) group.push(part.thumbnailVersion);
    });
    return groups;
  }, [sortedParts]);

  function toggleSort(column: ColumnDefinition) {
    if (!column.sortable) return;
    sortByKey(column.key);
  }

  function sortIcon(column: ColumnDefinition) {
    if (sortState.key !== column.key) return "↕";
    if (sortState.direction === "asc") return "↑";
    if (sortState.direction === "desc") return "↓";
    return "↕";
  }

  if (!sortedParts.length) {
    return isLoading ? (
      <PartsListSkeleton columnCount={visibleColumns.length} mobileMetaCount={mobileDetailColumns.length} />
    ) : (
      <div className="p-10 text-center text-sm text-slate-500">条件に一致する部品はありません。</div>
    );
  }
  return (
    <>
      {/* 再取得中はレイアウトに影響しない控えめな更新バーを表示。 */}
      {isLoading && <div className="h-0.5 animate-pulse bg-app/40" />}
      {wide !== false && <div className="hidden max-h-[calc(100vh-180px)] overflow-auto md:block">
        <table className="dense-table w-full min-w-[1040px] border-separate border-spacing-0" style={{ tableLayout: "fixed" }}>
          <colgroup>
            <col style={{ width: 40 }} />
            <col style={{ width: 40 }} />
            {visibleColumns.map((column) => (
              <col key={column.key} style={columnWidths[column.key] ? { width: columnWidths[column.key] } : undefined} className={columnWidths[column.key] ? undefined : column.width} />
            ))}
          </colgroup>
          <thead className="bg-white">
            <tr>
              <th className="!p-0 !text-center !align-middle">
                {isAdmin && <input type="checkbox" disabled={selectionDisabled} checked={selectedIds.size > 0 && selectedIds.size === sortedParts.length} onChange={toggleSelectAll} />}
              </th>
              <th></th>
              {visibleColumns.map((column) => (
                <th
                  key={column.key}
                  draggable={!fixedOrder}
                  onDragStart={fixedOrder ? undefined : () => setDraggingColumn(column.key)}
                  onDragEnd={() => setDraggingColumn(null)}
                  onDragOver={fixedOrder ? undefined : (event) => event.preventDefault()}
                  onDrop={(event) => handleColumnDrop(event, column.key)}
                  className={`relative ${draggingColumn === column.key ? "opacity-60" : ""}`}
                >
                  <button
                    className={`flex w-full items-center justify-between gap-1 text-left ${column.sortable ? "cursor-pointer" : fixedOrder ? "cursor-default" : "cursor-grab"}`}
                    onClick={() => toggleSort(column)}
                    title={column.sortable ? "クリックで昇順、降順、解除を切り替え" : fixedOrder ? "カテゴリ設定で列順変更" : "ドラッグで列順変更"}
                  >
                    <span className="truncate">{column.label}</span>
                    {column.sortable && <span className={sortState.key === column.key ? "text-app-link" : "text-slate-400"}>{sortIcon(column)}</span>}
                  </button>
                  <div
                    className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-slate-300"
                    onMouseDown={(e) => handleResizeStart(column.key, e)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedParts.map((part) => (
              <Fragment key={part.id}>
                <tr onClick={() => navigate(`/parts/${part.id}`, { state: actions.detailState })} className={`cursor-pointer ${selectedIds.has(part.id) ? "bg-app-soft/30" : ""}`}>
                  <td className="text-center" onClick={(event) => event.stopPropagation()}>
                    {isAdmin && <input type="checkbox" disabled={selectionDisabled} checked={selectedIds.has(part.id)} onChange={() => toggleSelect(part.id)} />}
                  </td>
                  <td onClick={(event) => event.stopPropagation()}>
                    <button className="toolbar-icon !size-6" onClick={() => setExpandedId(expandedId === part.id ? null : part.id)}>{expandedId === part.id ? "−" : "+"}</button>
                  </td>
                  {visibleColumns.map((column) => (
                    <td key={column.key} className={column.key === "categoryName" ? "whitespace-normal [overflow-wrap:anywhere]" : "overflow-hidden text-ellipsis whitespace-nowrap"} onClick={column.key === "actions" ? (event) => event.stopPropagation() : undefined}>
                      {column === photoColumn && part.thumbnailVersion ? (
                        <div className="flex items-center gap-2">
                          <PartThumbnail version={part.thumbnailVersion} />
                          <div className="min-w-0 truncate">{column.render(part)}</div>
                        </div>
                      ) : column.render(part)}
                    </td>
                  ))}
                </tr>
                {expandedId === part.id && (
                  <tr>
                    <td colSpan={visibleColumns.length + 2} className="bg-app-soft">
                      <div className="grid gap-3 p-2 text-xs lg:grid-cols-5">
                        <div><b>メモ</b><p className="mt-1 text-slate-600">{part.memo || "-"}</p></div>
                        <div><b>属性</b><p className="mt-1 text-slate-600">{part.attributes.map((a) => `${a.key}: ${a.value}${a.unit ?? ""}`).join(" / ") || "-"}</p></div>
                        <div><b>在庫履歴</b><p className="mt-1 text-slate-600">直近3件は詳細画面で確認できます</p></div>
                        <div><b>データシート</b><p className="mt-1">{part.datasheetUrl ? <a className="text-app-link underline" href={part.datasheetUrl}>リンクを開く</a> : "-"}</p></div>
                        <div><b>関連プロジェクト</b><p className="mt-1 text-slate-600">登録なし</p></div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>}
      {wide !== true && <div className="grid gap-2 p-3 md:hidden">
        {sortedParts.map((part, index) => (
          <article key={part.id} className={`relative rounded-md border border-slate-200 bg-white p-3 ${selectedIds.has(part.id) ? "border-app ring-1 ring-app" : ""}`} onClick={() => navigate(`/parts/${part.id}`, { state: actions.detailState })}>
            <div className="absolute left-3 top-3" onClick={(e) => e.stopPropagation()}>
              {isAdmin && <input type="checkbox" disabled={selectionDisabled} checked={selectedIds.has(part.id)} onChange={() => toggleSelect(part.id)} />}
            </div>
            <div className="flex min-w-0 items-start justify-between gap-2 pl-7">
              <PartThumbnail version={part.thumbnailVersion} size={52} group={mobilePhotos[Math.floor(index / photoGroupSize)]} />
              <div className="min-w-0 flex-1">
                <Link className="mobile-part-title block text-base font-semibold text-app-link" state={actions.detailState} to={`/parts/${part.id}`} onClick={(event) => event.stopPropagation()}>{part.modelNumber}</Link>
                <p className="mobile-part-meta mt-1 text-xs text-slate-500 [overflow-wrap:anywhere]" title={formatCategoryPath(part)}>{formatCategoryPath(part)}</p>
              </div>
              {isLowStock(part) && <span className="badge shrink-0 bg-app-soft text-app-danger">低在庫</span>}
            </div>
            <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 text-xs">
              {mobileDetailColumns.map((column) => (
                <div key={column.key} className="min-w-0">
                  <dt className="mobile-part-meta text-slate-500">{column.label}</dt>
                  <dd className="mobile-part-value mt-0.5 text-slate-900">{column.render(part)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()}>
                <PartActions part={part} actions={actions} mobile />
            </div>
          </article>
        ))}
      </div>}
    </>
  );
}

// 一覧本体と同じ容器・寸法で領域を予約する。列数・行数を実データに合わせてシフトを抑える。
function PartsListSkeleton({ columnCount, mobileMetaCount }: { columnCount: number; mobileMetaCount: number }) {
  const colSpan = columnCount + 2;
  return (
    <>
      <div className="hidden max-h-[calc(100vh-180px)] overflow-auto md:block">
        <table className="dense-table w-full min-w-[1040px] border-separate border-spacing-0" style={{ tableLayout: "fixed" }}>
          <thead className="bg-white">
            <tr>
              {Array.from({ length: colSpan }).map((_, index) => (
                <th key={index}><Skeleton className="h-4 w-16" /></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 8 }).map((_, row) => (
              <tr key={row}>
                {Array.from({ length: colSpan }).map((_, col) => (
                  <td key={col}><Skeleton className="h-4 w-full" /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-2 p-3 md:hidden">
        {Array.from({ length: 5 }).map((_, index) => (
          <article key={index} className="rounded-md border border-slate-200 bg-white p-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-1 h-3 w-24" />
            <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
              {Array.from({ length: Math.max(mobileMetaCount, 2) }).map((_, meta) => (
                <div key={meta} className="space-y-1">
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-4 w-20" />
                </div>
              ))}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              <Skeleton className="h-7 w-12" />
              <Skeleton className="h-7 w-12" />
              <Skeleton className="h-7 w-12" />
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
