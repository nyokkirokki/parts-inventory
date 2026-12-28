import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CategoryListHeader, PartStatus, PartSummary } from "@shared/types";
import { PartActions, type PartActionsProps } from "./PartActions";
import { quantity } from "@shared/engineering";
import { SpecText } from "../SpecText";
import { formatCategoryPath, formatDate, formatPrice } from "../../../lib/format";
import { resolveSpecColumnValue } from "../../../lib/spec-column-value";

type SortType = "string" | "number" | "date";
export type ColumnDefinition = {
  key: string;
  label: string;
  sortable: boolean;
  type: SortType;
  width: string;
  render: (part: PartSummary) => ReactNode;
  sortValue: (part: PartSummary) => string | number | null | undefined;
};

function stockBadge(part: PartSummary) {
  return <span>{part.stockQuantity}</span>;
}

function statusBadge(status: PartStatus | null | undefined) {
  if (!status) return <span className="text-slate-400">未設定</span>;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: status.color }} />
      <span className="truncate">{status.name}</span>
    </span>
  );
}

// ソート用：数値として解釈できれば数値を返す。空・非数値は null。
function storageLocation(part: PartSummary) {
  return [part.locationName, part.caseNumber].filter(Boolean).join(" / ") || "-";
}

export function usePartColumns(
  customHeaders: CategoryListHeader[],
  mixedCategory: boolean,
  sortByKey: (key: string) => void,
  actions: PartActionsProps,
) {
  return useMemo<ColumnDefinition[]>(() => {
    const defaultColumns: ColumnDefinition[] = [
      {
        key: "modelNumber",
        label: "型番・部品名",
        sortable: true,
        type: "string",
        width: "w-64",
        render: (part) => (
          <div className="flex flex-col">
            <Link className="font-semibold text-app-link hover:underline" state={actions.detailState} to={`/parts/${part.id}`} onClick={(event) => event.stopPropagation()}>
              {part.modelNumber}
            </Link>
            {part.name && part.name !== part.modelNumber && (
              <span className="text-xs text-slate-500 truncate">{part.name}</span>
            )}
            {part.archivedAt && <span className="mt-1 text-[10px] font-bold uppercase tracking-tight text-app-danger">アーカイブ済み</span>}
          </div>
        ),
        sortValue: (part) => part.modelNumber,
      },
      {
        key: "description",
        label: "説明",
        sortable: false,
        type: "string",
        width: "w-48",
        render: (part) => (
          <span className="truncate text-slate-600">{part.description || "-"}</span>
        ),
        sortValue: (part) => part.description ?? "",
      },
      {
        key: "manufacturer",
        label: "メーカー",
        sortable: true,
        type: "string",
        width: "w-36",
        render: (part) => (
          <button
            type="button"
            className="text-left text-slate-700 hover:text-app-link hover:underline"
            onClick={(e) => { e.stopPropagation(); sortByKey("manufacturer"); }}
            title="メーカーで並び替え"
          >
            {part.manufacturer || "-"}
          </button>
        ),
        sortValue: (part) => part.manufacturer ?? "",
      },
      {
        key: "categoryName",
        label: "カテゴリ",
        sortable: true,
        type: "string",
        width: "w-36",
        render: (part) => (
          <button
            type="button"
            className="text-left text-slate-700 hover:text-app-link hover:underline"
            onClick={(e) => { e.stopPropagation(); sortByKey("categoryName"); }}
            title="カテゴリで並び替え"
          >
            <span className="block whitespace-normal [overflow-wrap:anywhere]" title={formatCategoryPath(part)}>{formatCategoryPath(part)}</span>
          </button>
        ),
        sortValue: (part) => formatCategoryPath(part),
      },
      {
        key: "status",
        label: "ステータス",
        sortable: true,
        type: "string",
        width: "w-32",
        render: (part) => statusBadge(part.status),
        sortValue: (part) => part.status?.name ?? "",
      },
      {
        key: "stockQuantity",
        label: "在庫数",
        sortable: true,
        type: "number",
        width: "w-28",
        render: stockBadge,
        sortValue: (part) => part.stockQuantity,
      },
      {
        key: "location",
        label: "保管場所",
        sortable: true,
        type: "string",
        width: "w-40",
        render: (part) => (
          <button
            type="button"
            className="text-left text-slate-700 hover:text-app-link hover:underline"
            onClick={(e) => { e.stopPropagation(); sortByKey("location"); }}
            title="保管場所で並び替え"
          >
            {storageLocation(part)}
          </button>
        ),
        sortValue: storageLocation,
      },
      {
        key: "price",
        label: "単価",
        sortable: true,
        type: "number",
        width: "w-28",
        render: (part) => formatPrice(part.price),
        sortValue: (part) => part.price ?? 0,
      },
      {
        key: "footprint",
        label: "フットプリント",
        sortable: true,
        type: "string",
        width: "w-32",
        render: (part) => <span className="text-slate-700">{part.footprint || "-"}</span>,
        sortValue: (part) => part.footprint ?? "",
      },
      {
        key: "lowStockThreshold",
        label: "低在庫しきい値",
        sortable: true,
        type: "number",
        width: "w-28",
        render: (part) => <span className="text-slate-700">{part.lowStockThreshold}</span>,
        sortValue: (part) => part.lowStockThreshold,
      },
      {
        key: "purchaseUrl",
        label: "購入先",
        sortable: false,
        type: "string",
        width: "w-28",
        render: (part) =>
          part.purchaseUrl ? (
            <a className="text-app-link hover:underline" href={part.purchaseUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>リンク</a>
          ) : (
            "-"
          ),
        sortValue: (part) => part.purchaseUrl ?? "",
      },
      {
        key: "datasheetUrl",
        label: "データシート",
        sortable: false,
        type: "string",
        width: "w-28",
        render: (part) =>
          part.datasheetUrl ? (
            <a className="text-app-link hover:underline" href={part.datasheetUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>リンク</a>
          ) : (
            "-"
          ),
        sortValue: (part) => part.datasheetUrl ?? "",
      },
      {
        key: "memo",
        label: "メモ",
        sortable: false,
        type: "string",
        width: "w-48",
        render: (part) => <span className="truncate text-slate-600">{part.memo || "-"}</span>,
        sortValue: (part) => part.memo ?? "",
      },
      {
        key: "tags",
        label: "タグ",
        sortable: false,
        type: "string",
        width: "w-40",
        render: (part) =>
          part.tags.length > 0 ? (
            <span className="flex flex-wrap gap-1">
              {part.tags.map((tag) => (
                <span key={tag.id} className="badge border border-slate-200 bg-white text-slate-500">{tag.name}</span>
              ))}
            </span>
          ) : (
            "-"
          ),
        sortValue: (part) => part.tags.map((tag) => tag.name).join(", "),
      },
      {
        key: "createdAt",
        label: "作成日",
        sortable: true,
        type: "date",
        width: "w-28",
        render: (part) => <span className="text-slate-600">{formatDate(part.createdAt)}</span>,
        sortValue: (part) => part.createdAt,
      },
      {
        key: "updatedAt",
        label: "更新日",
        sortable: true,
        type: "date",
        width: "w-28",
        render: (part) => <span className="text-slate-600">{formatDate(part.updatedAt)}</span>,
        sortValue: (part) => part.updatedAt,
      },
      {
        key: "actions",
        label: "操作",
        sortable: false,
        type: "string",
        width: "w-40",
        render: (part) => (
          <div className="flex flex-wrap gap-1">
            <PartActions part={part} actions={actions} />
          </div>
        ),
        sortValue: () => "",
      },
    ];

    if (customHeaders.length === 0) {
      return defaultColumns;
    }

    // Map custom headers to ColumnDefinitions
    const configured = customHeaders.filter((header) => header.isVisible && header.fieldKey !== "archived").map((header): ColumnDefinition => {
      if (header.fieldKey) {
        if (header.fieldKey === "name") {
          return { key: "name", label: header.label, sortable: true, type: "string",
            width: "w-64",
            render: (part) => <Link state={actions.detailState} to={`/parts/${part.id}`} className="text-app-link hover:underline">{part.name || part.modelNumber}</Link>,
            sortValue: (part) => part.name };
        }
        const found = defaultColumns.find((c) => c.key === header.fieldKey);
        if (found) return { ...found, label: header.label };
      }

      if (header.attributeDefinitionId && header.attributeDefinition) {
        const ad = header.attributeDefinition;
        return {
          key: mixedCategory ? `mixed_attr_${ad.id}` : `attr_${ad.key}`,
          label: header.label,
          sortable: true,
          type: quantity(ad.key) || ad.dataType === "number" ? "number" : "string",
          width: "w-32",
          render: (part) => <SpecText text={resolveSpecColumnValue(part, ad, mixedCategory)?.display ?? "-"} />,
          sortValue: (part) => resolveSpecColumnValue(part, ad, mixedCategory)?.sort,
        };
      }

      return {
        key: `custom_${header.id}`,
        label: header.label,
        sortable: false,
        type: "string",
        width: "w-32",
        render: () => "-",
        sortValue: () => "",
      };
    });
    if (!configured.some((column) => column.key === "actions")) configured.push(defaultColumns.find((column) => column.key === "actions")!);
    return configured;
  }, [customHeaders, mixedCategory, sortByKey, actions]);
}
