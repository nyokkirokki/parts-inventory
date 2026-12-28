import { Link } from "react-router-dom";
import { useAccess } from "../../../lib/access";
import type { ColumnLayout } from "./useColumnLayout";

export function ColumnSettings({ layout, selectedCategoryId }: { layout: ColumnLayout; selectedCategoryId: string | null }) {
  const { isAdmin } = useAccess();
  const { resetColumnSettings, fixedOrder, visibleColumns, orderedColumns, hiddenColumns, moveColumn, toggleColumnVisibility } = layout;
  return (
    <div className="mt-2 grid gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs md:max-w-xl">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-slate-700">表示中の列</span>
        <button className="text-app-link underline" onClick={resetColumnSettings}>列設定をリセット</button>
      </div>
      {fixedOrder ? (
        <p className="text-xs text-slate-500">列順は固定されています。
          {isAdmin && <Link className="text-app-link underline" to={`/categories/${selectedCategoryId}/settings`}>カテゴリ設定で並び替える</Link>}
        </p>
      ) : <p className="text-[11px] text-slate-500">×で列を削除、←→で並び替えできます（最低1列は表示）。</p>}
      <div className="grid gap-1 sm:grid-cols-2">
        {visibleColumns.map((column, index) => (
          <div key={column.key} className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-1">
            <span className="truncate">{column.label}</span>
            <span className="flex gap-1">
              {!fixedOrder && <>
              <button className="toolbar-icon !size-6" disabled={index === 0} onClick={() => moveColumn(column.key, -1)} aria-label={`${column.label}を左へ`}>←</button>
              <button className="toolbar-icon !size-6" disabled={index === visibleColumns.length - 1} onClick={() => moveColumn(column.key, 1)} aria-label={`${column.label}を右へ`}>→</button>
              </>}
              <button className="toolbar-icon !size-6 text-app-danger" disabled={visibleColumns.length <= 1} onClick={() => toggleColumnVisibility(column.key)} aria-label={`${column.label}を削除`}>×</button>
            </span>
          </div>
        ))}
      </div>
      {orderedColumns.some((column) => hiddenColumns.includes(column.key)) && (
        <div className="grid gap-1 border-t border-slate-200 pt-2">
          <span className="font-medium text-slate-700">列を追加</span>
          <div className="flex flex-wrap gap-1">
            {orderedColumns
              .filter((column) => hiddenColumns.includes(column.key))
              .map((column) => (
                <button
                  key={column.key}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:border-app hover:text-app-link"
                  onClick={() => toggleColumnVisibility(column.key)}
                  aria-label={`${column.label}を追加`}
                >
                  ＋ {column.label}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
