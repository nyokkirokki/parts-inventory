import { isLowStock } from "../components/parts/list/isLowStock";
import { useAccess } from "../lib/access";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PartSummary } from "@shared/types";
import { BulkEditModal } from "../components/parts/list/BulkEditModal";
import { ColumnSettings } from "../components/parts/list/ColumnSettings";
import { PartSpecFilters } from "../components/parts/list/PartSpecFilters";
import { PartsListResults } from "../components/parts/list/PartsListResults";
import { useColumnLayout } from "../components/parts/list/useColumnLayout";
import { usePartColumns } from "../components/parts/list/usePartColumns";
import { useSortedParts, type SortDirection, type SortState } from "../components/parts/list/usePartSort";
import { usePartsListData } from "../components/parts/list/usePartsListData";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PartsSearchInput } from "../components/parts/PartsSearchInput";
import { CategorySidebar } from "../components/parts/CategorySidebar";
import { apiClient, type BulkUpdatePartsInput } from "../lib/api-client";
import { formatDate, formatPrice } from "../lib/format";
import { updatePartsFilters, toggleSearchParamValue } from "../lib/url-filters";

const tabs: { label: string; archived?: string; stockStatus?: string; q?: string }[] = [
  { label: "パーツ", archived: "active" },
  { label: "在庫あり", stockStatus: "in_stock" },
  { label: "アーカイブ済み", archived: "archived" },
];

export function PartsListPage() {
  const { isAdmin, canEdit } = useAccess();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mutationError, setMutationError] = useState("");
  const [revision, setRevision] = useState(0);
  const mutationLock = useRef(false);
  const { parts, recentParts, totalCount, stats, categories, customHeaders, tags, statuses, mixedCategory, isLoading, selectionDisabled, error } =
    usePartsListData(searchParams, setSearchParams, revision);
  const sortState: SortState = useMemo(() => ({
    key: searchParams.get("sort") || null,
    direction: (searchParams.get("direction") as SortDirection) || null,
  }), [searchParams]);
  const selectedCategoryId = searchParams.get("categoryId");
  const [showColumnSettings, setShowColumnSettings] = useState(false);
  const showLowStockOnly = searchParams.get("stockStatus") === "low_stock";
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isBulkEditing, setIsBulkEditing] = useState(false);

  useEffect(() => {
    setSelectedIds(previous => previous.size ? new Set() : previous);
    setIsBulkEditing(false);
  }, [searchParams]);

  const selectedTagIdSet = useMemo(() => new Set(searchParams.getAll("tagId")), [searchParams]);
  const selectedStatusId = searchParams.get("statusId") ?? "";
  const outOfStock = parts.filter((part) => part.stockQuantity === 0);
  const lowStock = parts.filter(isLowStock);

  const applySort = useCallback((key: string | null, direction: SortDirection | null) => {
    setSearchParams(updatePartsFilters(searchParams, { sort: key, direction: key ? direction : null }));
  }, [searchParams, setSearchParams]);

  const sortByKey = useCallback((key: string) => {
    // asc → desc → 解除 の3段階トグル
    if (sortState.key !== key) applySort(key, "asc");
    else if (sortState.direction === "asc") applySort(key, "desc");
    else applySort(null, null);
  }, [applySort, sortState]);

  const runMutation = useCallback(async (action: () => Promise<unknown>, fallback: string) => {
    if (mutationLock.current) return false;
    mutationLock.current = true;
    setMutationError("");
    try {
      await action();
      setSelectedIds(new Set());
      setRevision((current) => current + 1);
      return true;
    } catch (err) {
      setMutationError(err instanceof Error ? err.message : fallback);
      return false;
    } finally {
      mutationLock.current = false;
    }
  }, []);

  const archivePart = useCallback(async (part: PartSummary) => {
    if (!confirm(`${part.modelNumber} をアーカイブしますか？`)) return;
    await runMutation(() => apiClient.deletePart(part.id), "削除に失敗しました。");
  }, [runMutation]);
  const restorePart = useCallback(async (part: PartSummary) => {
    if (!confirm(`${part.modelNumber} を復元しますか？`)) return;
    await runMutation(() => apiClient.restorePart(part.id), "復元に失敗しました。");
  }, [runMutation]);
  const permanentlyDeletePart = useCallback(async (part: PartSummary) => {
    if (!confirm(`${part.modelNumber} を完全に削除しますか？この操作は元に戻せません。`)) return;
    await runMutation(() => apiClient.permanentlyDeletePart(part.id), "完全削除に失敗しました。");
  }, [runMutation]);
  const duplicatePart = useCallback((part: PartSummary) => {
    navigate(`/parts/new?duplicate=${part.id}`);
  }, [navigate]);

  const actions = useMemo(() => ({ detailState: { partsSearch: searchParams.toString() }, archivePart, restorePart, permanentlyDeletePart, duplicatePart }),
    [searchParams, archivePart, restorePart, permanentlyDeletePart, duplicatePart]);
  const columns = usePartColumns(customHeaders, mixedCategory, sortByKey, actions);
  const layout = useColumnLayout(columns, selectedCategoryId, customHeaders.length > 0);
  const sortedParts = useSortedParts(parts, columns, sortState, selectedCategoryId);
  const canBulkEdit = !selectionDisabled && selectedIds.size > 0 &&
    sortedParts.filter(part => selectedIds.has(part.id)).length === selectedIds.size;

  function toggleSelectAll() {
    if (selectionDisabled) return;
    if (selectedIds.size === sortedParts.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedParts.map((p) => p.id)));
    }
  }

  function toggleSelect(id: number) {
    if (selectionDisabled) return;
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  async function bulkArchive() {
    if (!canBulkEdit) return;
    if (!confirm(`選択された ${selectedIds.size} 件の部品をアーカイブしますか？`)) return;
    await runMutation(() => apiClient.bulkArchiveParts([...selectedIds]), "一括アーカイブに失敗しました。");
  }

  async function bulkUpdate(data: BulkUpdatePartsInput) {
    if (!canBulkEdit) return;
    if (await runMutation(() => apiClient.bulkUpdateParts([...selectedIds], data), "一括編集に失敗しました。")) setIsBulkEditing(false);
  }

  const currentPage = Number(searchParams.get("page") ?? "1");
  const currentPageSize = Number(searchParams.get("pageSize") ?? localStorage.getItem("parts_page_size") ?? "50");
  const totalPages = Math.max(1, Math.ceil(totalCount / currentPageSize));

  function goToPage(page: number) {
    const next = new URLSearchParams(searchParams);
    if (page <= 1) next.delete("page");
    else next.set("page", String(page));
    setSearchParams(next);
    // ページ送り(クエリのみ変化)では先頭へ戻らないため、明示的にスクロールする。
    window.scrollTo({ top: 0 });
  }

  function updateFilter(key: string, value: string) {
    setSearchParams(updatePartsFilters(searchParams, { [key]: value }));
  }

  function toggleTagFilter(tagId: number) {
    setSearchParams(toggleSearchParamValue(searchParams, "tagId", String(tagId)));
  }

  function clearTagFilter() {
    updateFilter("tagId", "");
  }

  return (
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[200px_minmax(0,1fr)] 2xl:grid-cols-[200px_minmax(0,1fr)_280px]">
      <CategorySidebar categories={categories} selectedId={selectedCategoryId} onSelect={(id) => updateFilter("categoryId", id)} isLoading={isLoading} />
      <section className="min-w-0 panel-card">
        <div className="border-b border-slate-200 px-3 py-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold text-slate-950">部品一覧</h1>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {canEdit && <Link to="/parts/new" className="btn btn-primary">＋ 作成</Link>}
              {isAdmin && <Link to="/export" className="btn">エクスポート</Link>}
            </div>
          </div>
          {stats && (
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-app/40 bg-app-soft px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-app-link">
                総在庫価格
                <span className="rounded bg-app-link/10 px-1 py-0.5 text-[10px] font-bold uppercase tracking-tight text-app-link">Beta</span>
              </span>
              <span className="text-base font-bold text-slate-900">{formatPrice(stats.totalValue)}</span>
              <span className="text-slate-500">総在庫数 {stats.totalStock.toLocaleString()}</span>
              <span className="text-slate-500">対象 {stats.count.toLocaleString()}件（単価あり {stats.valuedCount.toLocaleString()}件）</span>
              {stats.valuedCount < stats.count && <span className="text-app-danger">※単価未設定の部品は0円として集計</span>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.label}
                className={`btn ${searchParams.get("archived") === tab.archived || (!searchParams.get("archived") && tab.archived === "active") ? "border-app bg-app-soft text-app-link" : ""}`}
                onClick={() => setSearchParams(updatePartsFilters(searchParams, {
                  archived: tab.archived, stockStatus: tab.stockStatus, q: tab.q,
                }))}
              >
                {tab.label}
              </button>
            ))}
            <PartsSearchInput value={searchParams.get("q") ?? ""} onValueChange={(value) => updateFilter("q", value)} />
            <select className="h-8 rounded border border-slate-300 px-2 text-xs" value={searchParams.get("categoryId") ?? ""} onChange={(event) => updateFilter("categoryId", event.target.value)}>
              <option value="">全カテゴリ</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.parentId == null ? category.name : `${categories.find((c) => c.id === category.parentId)?.name ?? ""} / ${category.name}`}</option>)}
            </select>
            <select className="h-8 rounded border border-slate-300 px-2 text-xs" value={selectedStatusId} onChange={(event) => updateFilter("statusId", event.target.value)}>
              <option value="">全ステータス</option>
              {statuses.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}
            </select>
            <select className="h-8 rounded border border-slate-300 px-2 text-xs" value={searchParams.get("stockStatus") ?? "all"} onChange={(event) => updateFilter("stockStatus", event.target.value)}>
              <option value="all">在庫すべて</option>
              <option value="in_stock">在庫あり</option>
              <option value="out_of_stock">在庫切れ</option>
              <option value="low_stock">低在庫</option>
            </select>
            <div className="flex w-full items-center gap-1.5 md:hidden">
              <select className="h-8 min-w-0 flex-1 rounded border border-slate-300 px-2 text-xs" value={sortState.key ?? ""} onChange={(event) => applySort(event.target.value || null, event.target.value ? (sortState.direction ?? "asc") : null)}>
                <option value="">並び替えなし</option>
                {layout.visibleColumns.filter((column) => column.sortable).map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}
              </select>
              <button
                className={`btn shrink-0 ${sortState.direction === "asc" ? "border-app bg-app-soft text-app-link" : ""}`}
                disabled={!sortState.key}
                onClick={() => sortState.key && applySort(sortState.key, "asc")}
              >
                昇順
              </button>
              <button
                className={`btn shrink-0 ${sortState.direction === "desc" ? "border-app bg-app-soft text-app-link" : ""}`}
                disabled={!sortState.key}
                onClick={() => sortState.key && applySort(sortState.key, "desc")}
              >
                降順
              </button>
              <button className="btn shrink-0" disabled={!sortState.key} onClick={() => applySort(null, null)}>解除</button>
            </div>
            {showLowStockOnly && <button className="btn border-app bg-app-soft text-app-link" onClick={() => updateFilter("stockStatus", "all")}>低在庫フィルタ解除</button>}
            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              表示件数
              <select
                className="h-8 rounded border border-slate-300 px-2 text-xs"
                value={searchParams.get("pageSize") ?? localStorage.getItem("parts_page_size") ?? "50"}
                onChange={(event) => {
                  const value = event.target.value;
                  localStorage.setItem("parts_page_size", value);
                  updateFilter("pageSize", value);
                }}
              >
                <option value="20">20</option>
                <option value="50">50</option>
                <option value="100">100</option>
                <option value="200">200</option>
              </select>
            </label>
            <button className="btn" onClick={() => setShowColumnSettings((current) => !current)}>表示列</button>
          </div>
          {mixedCategory && <p className="mt-2 text-xs text-slate-500">親カテゴリ配下の部品を、選択中の親カテゴリの表示列設定で表示します。仕様条件の絞り込みは個別カテゴリを選択してください。</p>}
          {!mixedCategory && selectedCategoryId && (
            <PartSpecFilters key={selectedCategoryId} headers={customHeaders} value={searchParams.get("attrs")}
              onChange={value => updateFilter("attrs", value)} />
          )}
          {showColumnSettings && <ColumnSettings layout={layout} selectedCategoryId={selectedCategoryId} />}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="text-xs font-medium text-slate-500">ステータス</span>
            {statuses.map((status) => {
              const selected = selectedStatusId === String(status.id);
              return (
                <button
                  key={status.id}
                  className={`badge border ${selected ? "border-app bg-app-soft text-app-link" : "border-slate-200 bg-white text-slate-500"}`}
                  onClick={() => updateFilter("statusId", selected ? "" : String(status.id))}
                >
                  <span className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: status.color }} />
                  {status.name}
                </button>
              );
            })}
            {selectedStatusId && <button className="text-xs text-slate-500 underline" onClick={() => updateFilter("statusId", "")}>解除</button>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="text-xs font-medium text-slate-500">タグ</span>
            {tags.map((tag) => {
              const selected = selectedTagIdSet.has(String(tag.id));
              return <button key={tag.id} className={`badge border ${selected ? "border-app bg-app-soft text-app-link" : "border-slate-200 bg-white text-slate-500"}`} onClick={() => toggleTagFilter(tag.id)}>{tag.name}</button>;
            })}
            {selectedTagIdSet.size > 0 && <button className="text-xs text-slate-500 underline" onClick={clearTagFilter}>解除</button>}
          </div>
        </div>

        {(mutationError || error) && <div role="alert" className="m-3 rounded border border-app bg-app-soft px-3 py-2 text-sm text-app-danger">{mutationError || error}</div>}
        <PartsListResults sortedParts={sortedParts} layout={layout} actions={actions} isLoading={isLoading}
          selectionDisabled={selectionDisabled} selectedIds={selectedIds} toggleSelect={toggleSelect} toggleSelectAll={toggleSelectAll}
          sortState={sortState} sortByKey={sortByKey} />
        {totalPages > 1 && (
          <div className="flex flex-col gap-2 border-t border-slate-200 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
            <span className="text-slate-500">全 {totalCount} 件中 {(currentPage - 1) * currentPageSize + 1}〜{Math.min(currentPage * currentPageSize, totalCount)} 件</span>
            <div className="flex flex-wrap items-center gap-1">
              <button className="btn" disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}>前へ</button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
                .reduce<(number | "...")[]>((acc, p, i, arr) => {
                  if (i > 0 && p - (arr[i - 1] ?? 0) > 1) acc.push("...");
                  acc.push(p);
                  return acc;
                }, [])
                .map((p, i) =>
                  p === "..." ? (
                    <span key={`ellipsis-${i}`} className="px-1 text-slate-400">...</span>
                  ) : (
                    <button key={p} className={`min-w-[32px] rounded px-2 py-1.5 ${p === currentPage ? "bg-slate-900 text-white" : "hover:bg-slate-100"}`} onClick={() => goToPage(p)}>
                      {p}
                    </button>
                  ),
                )}
              <button className="btn" disabled={currentPage >= totalPages} onClick={() => goToPage(currentPage + 1)}>次へ</button>
            </div>
          </div>
        )}
      </section>

      <aside className="grid min-w-0 content-start gap-2 lg:col-start-2 2xl:col-start-3">
        <section className="panel-card p-3">
          <h2 className="mb-2 text-sm font-semibold">最近の変更</h2>
          <div className="grid gap-2 text-xs">
            {recentParts.map((part) => <Link key={part.id} state={actions.detailState} to={`/parts/${part.id}`} className="flex justify-between gap-2 border-b border-slate-100 pb-1"><span>{part.modelNumber}</span><span className="text-slate-500">{formatDate(part.updatedAt)}</span></Link>)}
          </div>
        </section>
        <section className="panel-card p-3">
          <h2 className="mb-2 text-sm font-semibold">低在庫アラート</h2>
          <div className="grid gap-2 text-xs">
            <button className="rounded bg-app-soft p-2 text-left text-app-danger hover:underline" onClick={() => updateFilter("stockStatus", "out_of_stock")}>在庫切れ: {outOfStock.length}件</button>
            <button className="rounded bg-app-soft p-2 text-left text-app-link hover:underline" onClick={() => updateFilter("stockStatus", "low_stock")}>低在庫アラート: {lowStock.length}件</button>
          </div>
        </section>
      </aside>

      {canBulkEdit && (
        <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 rounded-full border border-slate-200 bg-white/90 px-6 py-3 shadow-xl backdrop-blur-md">
          <span className="text-sm font-bold text-slate-700">{selectedIds.size} 件選択中</span>
          <div className="h-4 w-px bg-slate-200" />
          <div className="flex items-center gap-2">
            <button className="btn btn-primary" onClick={() => setIsBulkEditing(true)}>一括編集</button>
            <button className="btn text-app-danger hover:bg-red-50" onClick={bulkArchive}>一括削除</button>
            <button className="btn" onClick={() => setSelectedIds(new Set())}>解除</button>
          </div>
        </div>
      )}

      {canBulkEdit && isBulkEditing && (
        <BulkEditModal
          selectedCount={selectedIds.size}
          categories={categories}
          statuses={statuses}
          onClose={() => setIsBulkEditing(false)}
          onSave={bulkUpdate}
        />
      )}
    </div>
  );
}
