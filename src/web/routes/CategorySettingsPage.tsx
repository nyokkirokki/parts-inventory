import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { AttributeDefinition, Category, CategoryListHeader } from "@shared/types";
import { Loading } from "../components/ui/Loading";
import { apiClient } from "../lib/api-client";
import { specificationIdentity } from "@shared/specification-identity";

const FIELD_OPTIONS: { value: string; label: string }[] = [
  { value: "modelNumber", label: "型番・部品名" },
  { value: "name", label: "部品名" },
  { value: "description", label: "説明" },
  { value: "manufacturer", label: "メーカー" },
  { value: "categoryName", label: "カテゴリ" },
  { value: "status", label: "ステータス" },
  { value: "location", label: "保管場所" },
  { value: "stockQuantity", label: "在庫数" },
  { value: "price", label: "単価" },
  { value: "footprint", label: "フットプリント" },
  { value: "lowStockThreshold", label: "低在庫しきい値" },
  { value: "purchaseUrl", label: "購入先" },
  { value: "datasheetUrl", label: "データシート" },
  { value: "memo", label: "メモ" },
  { value: "tags", label: "タグ" },
  { value: "createdAt", label: "作成日" },
  { value: "updatedAt", label: "更新日" },
  { value: "actions", label: "操作" },
];

const FIELD_LABELS: Record<string, string> = Object.fromEntries(FIELD_OPTIONS.map((f) => [f.value, f.label]));
const HIDDEN_FIELD_KEYS = new Set(["archived"]);

type UnifiedRow = {
  rowType: "builtin" | "spec";
  fieldKey?: string | null;
  label: string;
  dataType: "text" | "number" | "boolean" | "date";
  unit: string;
  isSearchable: boolean;
  sortOrder: number;
  isVisible: boolean;
  attributeId?: number;
  headerId?: number;
  /** Tracks the original attribute key for remapping after save */
  _originalKey?: string;
  definitionLabel?: string;
  groupName?: string | null;
};

// Standard choices from the existing inventory schema, plus mounting style.
const SPEC_PRESETS: { key: string; label: string; dataType: UnifiedRow["dataType"]; unit: string }[] = [
  { key: "package", label: "パッケージ", dataType: "text", unit: "" },
  { key: "mounting_type", label: "実装形態", dataType: "text", unit: "" },
  { key: "resistance", label: "抵抗値", dataType: "number", unit: "Ω" },
  { key: "capacitance", label: "静電容量", dataType: "number", unit: "F" },
  { key: "voltage", label: "定格電圧", dataType: "number", unit: "V" },
  { key: "rated_voltage", label: "耐圧", dataType: "number", unit: "V" },
  { key: "material", label: "材質", dataType: "text", unit: "" },
  { key: "tolerance", label: "許容差", dataType: "number", unit: "%" },
  { key: "power_rating", label: "定格電力", dataType: "number", unit: "W" },
  { key: "pins", label: "ピン数", dataType: "number", unit: "" },
  { key: "supply_voltage", label: "電源電圧", dataType: "number", unit: "V" },
  { key: "interface", label: "インターフェース", dataType: "text", unit: "" },
  { key: "frequency", label: "周波数", dataType: "number", unit: "Hz" },
];

function mergeToRows(attrs: AttributeDefinition[], headers: CategoryListHeader[]): UnifiedRow[] {
  const rows: UnifiedRow[] = [];
  const usedAttrIds = new Set<number>();

  for (const h of headers) {
    if (h.fieldKey && HIDDEN_FIELD_KEYS.has(h.fieldKey)) continue;

    if (h.fieldKey) {
      rows.push({
        rowType: "builtin",
        fieldKey: h.fieldKey,
        label: h.label,
        dataType: "text",
        unit: "",
        isSearchable: false,
        sortOrder: h.sortOrder,
        isVisible: h.isVisible,
        headerId: h.id,
      });
    } else if (h.attributeDefinitionId && h.attributeDefinition) {
      const ad = h.attributeDefinition;
      usedAttrIds.add(ad.id);
      rows.push({
        rowType: "spec",
        label: h.label,
        dataType: ad.dataType,
        unit: ad.unit ?? "",
        isSearchable: ad.isSearchable,
        sortOrder: h.sortOrder,
        isVisible: h.isVisible,
        attributeId: ad.id,
        headerId: h.id,
        _originalKey: ad.key,
        definitionLabel: ad.label,
        groupName: ad.groupName,
      });
    }
  }

  // Attributes not referenced by any header
  for (const ad of attrs) {
    if (!usedAttrIds.has(ad.id)) {
      rows.push({
        rowType: "spec",
        label: ad.label,
        dataType: ad.dataType,
        unit: ad.unit ?? "",
        isSearchable: ad.isSearchable,
        sortOrder: ad.sortOrder,
        isVisible: false,
        attributeId: ad.id,
        _originalKey: ad.key,
        definitionLabel: ad.label,
        groupName: ad.groupName,
      });
    }
  }

  rows.sort((a, b) => a.sortOrder - b.sortOrder);
  return rows;
}

export function CategorySettingsPage() {
  const { id: categoryIdStr } = useParams();
  const categoryId = Number(categoryIdStr);

  const [category, setCategory] = useState<Category | null>(null);
  const [rows, setRows] = useState<UnifiedRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError("");
    setMessage("");
    Promise.all([
      apiClient.listCategories().then((cats) => cats.find((c) => c.id === categoryId) || null),
      apiClient.listCategoryAttributes(categoryId),
      apiClient.listCategoryHeaders(categoryId),
    ])
      .then(([cat, attrData, headerData]) => {
        if (!active) return;
        setCategory(cat);
        setRows(mergeToRows(attrData, headerData));
      })
      .catch((err) => { if (active) { setCategory(null); setError(err.message); } })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [categoryId]);

  async function handleSave() {
    // Validate
    const builtinKeys = new Set<string>();
    for (const row of rows) {
      if (!row.label.trim()) {
        setError("表示名は必須です。");
        return;
      }
      if (row.rowType === "builtin" && !row.fieldKey) {
        setError("基本列のフィールドを選択してください。");
        return;
      }
      if (row.rowType === "builtin" && row.fieldKey) {
        if (builtinKeys.has(row.fieldKey)) { setError("同じ基本列は複数登録できません。"); return; }
        builtinKeys.add(row.fieldKey);
      }
    }

    setIsSaving(true);
    setMessage("");
    setError("");
    try {
      // Save definitions and list headers together. The server maps new
      // definitions to headers by input index, not by possibly duplicate labels.
      const specRows = rows.filter((r) => r.rowType === "spec");
      const attrInputs = specRows.map((r, i) => ({
        id: r.attributeId,
        key: r._originalKey,
        groupName: r.groupName,
        label: r.definitionLabel ?? r.label,
        dataType: r.dataType,
        unit: r.unit || null,
        isSearchable: r.isSearchable,
        sortOrder: i * 10,
      }));

      const headerInputs = rows.map((r, i) => ({
        id: r.headerId,
        fieldKey: r.rowType === "builtin" ? r.fieldKey as CategoryListHeader["fieldKey"] : null,
        attributeIndex: r.rowType === "spec" ? specRows.indexOf(r) : undefined,
        label: r.label,
        sortOrder: i * 10,
        isVisible: r.isVisible,
      }));
      await apiClient.updateCategoryConfiguration(categoryId, { attributes: attrInputs, headers: headerInputs });
      const [savedAttrs, savedHeaders] = await Promise.all([
        apiClient.listCategoryAttributes(categoryId), apiClient.listCategoryHeaders(categoryId),
      ]);

      // Reload unified state
      setRows(mergeToRows(savedAttrs, savedHeaders));
      setMessage("設定を保存しました。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました。");
    } finally {
      setIsSaving(false);
    }
  }

  function updateRow(index: number, patch: Partial<UnifiedRow>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function moveRow(index: number, offset: -1 | 1) {
    setMessage("");
    setRows(current => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function removeRow(index: number) {
    setRows(prev => prev.flatMap((row, i) => {
      if (i !== index) return [row];
      // A persisted specification is inventory metadata, not just a column.
      return row.rowType === "spec" && row.attributeId ? [{ ...row, isVisible: false }] : [];
    }));
  }

  function addBuiltin() {
    setRows((prev) => [
      ...prev,
      {
        rowType: "builtin",
        fieldKey: "",
        label: "",
        dataType: "text",
        unit: "",
        isSearchable: false,
        sortOrder: prev.length * 10,
        isVisible: true,
      },
    ]);
  }

  function selectSpec(index: number, choice: string) {
    setRows(prev => {
      const draft = prev[index];
      if (!draft || draft.rowType !== "spec" || draft.attributeId || draft.headerId) return prev;
      if (choice.startsWith("existing:")) {
        const id = Number(choice.slice(9));
        return prev.map(row => row.attributeId === id ? { ...row, isVisible: true } : row).filter((_, i) => i !== index);
      }
      const preset = SPEC_PRESETS.find(item => item.key === choice);
      if (!preset) return prev;
      const identity = specificationIdentity(preset.key, preset.label);
      const exact = prev.findIndex((row, i) => i !== index && row.rowType === "spec" &&
        (row._originalKey === preset.key || row.label.trim() === preset.label));
      const equivalent = prev.map((row,i)=>({row,i})).filter(({row,i})=>i!==index && row.rowType==="spec" && identity!==null &&
        specificationIdentity(row._originalKey,row.definitionLabel??row.label)===identity);
      const existing = exact >= 0 ? exact : equivalent.length===1 ? equivalent[0].i : -1;
      if (existing >= 0) {
        return prev.map((row, i) => i === existing ? { ...row, isVisible: true } : row).filter((_, i) => i !== index);
      }
      if(equivalent.length>1) return prev;
      return prev.map((row, i) => i === index ? { ...row, label: preset.label, dataType: preset.dataType, unit: preset.unit, _originalKey: preset.key } : row);
    });
  }

  function addSpec() {
    setRows((prev) => [
      ...prev,
      {
        rowType: "spec",
        label: "",
        dataType: "text",
        unit: "",
        isSearchable: true,
        sortOrder: prev.length * 10,
        isVisible: true,
      },
    ]);
  }

  if (isLoading) return <Loading />;
  if (!category) return <div role="alert" className="p-4 text-app-danger">{error || "カテゴリが見つかりません。"}</div>;

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-20">
      <header className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div>
          <nav className="mb-1 flex items-center gap-2 text-xs text-slate-500">
            <Link to="/categories" className="hover:text-app-link hover:underline">カテゴリ管理</Link>
            <span>/</span>
            <span className="font-semibold text-slate-900">{category.name}</span>
          </nav>
          <h1 className="text-xl font-bold text-slate-900">カテゴリ設定</h1>
          <p className="mt-1 text-xs text-slate-500">仕様項目の定義と、部品一覧での表示列を設定します。</p>
        </div>
        <div className="flex items-center gap-3">
          {message && <span className="text-sm font-medium text-app-link">{message}</span>}
          {error && <span role="alert" className="text-sm font-medium text-app-danger">{error}</span>}
          <button className="btn btn-primary h-10 px-6" onClick={handleSave} disabled={isSaving}>
            {isSaving ? "保存中..." : "変更を保存"}
          </button>
        </div>
      </header>

      <section className="panel-card">
        <div className="border-b border-slate-100 p-4">
          <h2 className="text-base font-bold text-slate-900">表示列・仕様項目</h2>
          <p className="mt-1 text-xs text-slate-500">上下ボタンで並べ替えて保存すると、このカテゴリの一覧では上から順に左から表示されます。既存の仕様項目を一覧から外しても、登録済みの値は保持されます。</p>
        </div>
        <div className="space-y-3 p-4">
          {rows.map((row, index) => (
            <div key={index} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center gap-2 text-xs">
                <span className="text-slate-500">表示順 {index + 1}</span>
                <button className="btn" disabled={isSaving || index === 0} aria-label={row.label + "を上へ"} onClick={() => moveRow(index,-1)}>↑ 上へ</button>
                <button className="btn" disabled={isSaving || index === rows.length - 1} aria-label={row.label + "を下へ"} onClick={() => moveRow(index,1)}>↓ 下へ</button>
              </div>
              {row.rowType === "builtin" ? (
                <BuiltinRowEditor row={row} index={index} onUpdate={updateRow} onRemove={removeRow} />
              ) : (
                <>
                  {!row.attributeId && !row.headerId && (
                    <label className="mb-2 grid gap-1 text-xs text-slate-600">
                      仕様項目を選択
                      <select className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" value="" onChange={e => selectSpec(index, e.target.value)}>
                        <option value="">選択するか、下に新規入力してください</option>
                        <optgroup label="既存の仕様項目">
                          {rows.filter(other => other.rowType === "spec" && other.attributeId && !other.isVisible).map(other =>
                            <option key={other.attributeId} value={`existing:${other.attributeId}`}>{other.label}</option>)}
                        </optgroup>
                        <optgroup label="標準の仕様項目">
                          {SPEC_PRESETS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                        </optgroup>
                      </select>
                    </label>
                  )}
                  <SpecRowEditor row={row} index={index} onUpdate={updateRow} onRemove={removeRow} />
                </>
              )}
            </div>
          ))}

          {rows.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-400">まだ項目がありません。下のボタンから追加してください。</p>
          )}

          <div className="flex gap-2">
            <button
              className="flex-1 rounded-lg border-2 border-dashed border-slate-200 py-3 text-sm font-medium text-slate-500 hover:border-app-link hover:text-app-link transition-colors"
              onClick={addBuiltin}
            >
              ＋ 基本列を追加
            </button>
            <button
              className="flex-1 rounded-lg border-2 border-dashed border-slate-200 py-3 text-sm font-medium text-slate-500 hover:border-app-link hover:text-app-link transition-colors"
              onClick={addSpec}
            >
              ＋ 仕様項目を追加
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function BuiltinRowEditor({
  row,
  index,
  onUpdate,
  onRemove,
}: {
  row: UnifiedRow;
  index: number;
  onUpdate: (i: number, patch: Partial<UnifiedRow>) => void;
  onRemove: (i: number) => void;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">基本列</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">フィールド</label>
          <select
            className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
            value={row.fieldKey || ""}
            onChange={(e) => {
              const key = e.target.value;
              const patch: Partial<UnifiedRow> = { fieldKey: key || null };
              if (key && !row.label.trim() && FIELD_LABELS[key]) {
                patch.label = FIELD_LABELS[key];
              }
              onUpdate(index, patch);
            }}
          >
            <option value="">選択してください</option>
            {FIELD_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">表示名</label>
          <input
            className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
            value={row.label}
            onChange={(e) => onUpdate(index, { label: e.target.value })}
            placeholder="例: 型番"
          />
        </div>
      </div>
      <RowFooter row={row} index={index} onUpdate={onUpdate} onRemove={onRemove} />
    </div>
  );
}

function SpecRowEditor({
  row,
  index,
  onUpdate,
  onRemove,
}: {
  row: UnifiedRow;
  index: number;
  onUpdate: (i: number, patch: Partial<UnifiedRow>) => void;
  onRemove: (i: number) => void;
}) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-blue-600">仕様項目</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{row.attributeId ? "一覧での表示名" : "項目名"}</label>
          <input
            className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
            value={row.label}
            onChange={(e) => onUpdate(index, { label: e.target.value })}
            placeholder="例: 抵抗値"
          />
          {row.attributeId && <p className="text-xs text-slate-500">仕様定義: {row.definitionLabel ?? row.label}</p>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">データ型</label>
            <select
              className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
              value={row.dataType}
              onChange={(e) => onUpdate(index, { dataType: e.target.value as UnifiedRow["dataType"] })}
            >
              <option value="text">テキスト</option>
              <option value="number">数値</option>
              <option value="boolean">真偽値</option>
              <option value="date">日付</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">単位</label>
            <input
              className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
              value={row.unit}
              onChange={(e) => onUpdate(index, { unit: e.target.value })}
              placeholder="例: Ω"
            />
          </div>
        </div>
      </div>
      <RowFooter row={row} index={index} onUpdate={onUpdate} onRemove={onRemove} showSearchable />
    </div>
  );
}

function RowFooter({
  row,
  index,
  onUpdate,
  onRemove,
  showSearchable,
}: {
  row: UnifiedRow;
  index: number;
  onUpdate: (i: number, patch: Partial<UnifiedRow>) => void;
  onRemove: (i: number) => void;
  showSearchable?: boolean;
}) {
  return (
    <div className="flex items-center justify-between border-t border-slate-200 pt-2">
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={row.isVisible}
            onChange={(e) => onUpdate(index, { isVisible: e.target.checked })}
          />
          一覧に表示
        </label>
        {showSearchable && (
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={row.isSearchable}
              onChange={(e) => onUpdate(index, { isSearchable: e.target.checked })}
            />
            検索対象
          </label>
        )}
      </div>
      <button className="text-xs font-medium text-app-danger hover:underline" onClick={() => onRemove(index)}>{row.rowType === "spec" && row.attributeId ? "一覧から外す" : "削除"}</button>
    </div>
  );
}
