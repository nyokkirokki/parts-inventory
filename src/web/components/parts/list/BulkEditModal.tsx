import { useState } from "react";
import type { Category, PartStatus } from "@shared/types";
import type { BulkUpdatePartsInput } from "../../../lib/api-client";

export function BulkEditModal({
  selectedCount,
  categories,
  statuses,
  onClose,
  onSave,
}: {
  selectedCount: number;
  categories: Category[];
  statuses: PartStatus[];
  onClose: () => void;
  onSave: (data: BulkUpdatePartsInput) => void;
}) {
  const [categoryId, setCategoryId] = useState<number | "">("");
  const [statusId, setStatusId] = useState<number | "" | "none">("");
  const [manufacturer, setManufacturer] = useState<string | undefined>(undefined);
  const [footprint, setFootprint] = useState<string | undefined>(undefined);
  const [locationName, setLocationName] = useState<string | undefined>(undefined);
  const [caseNumber, setCaseNumber] = useState<string | undefined>(undefined);
  const [lowStockThreshold, setLowStockThreshold] = useState<number | undefined>(undefined);

  function handleSave() {
    const data: BulkUpdatePartsInput = {};
    if (categoryId !== "") data.categoryId = categoryId;
    if (statusId === "none") data.statusId = null;
    else if (statusId !== "") data.statusId = statusId;
    if (manufacturer !== undefined) data.manufacturer = manufacturer;
    if (footprint !== undefined) data.footprint = footprint;
    if (locationName !== undefined) data.locationName = locationName;
    if (caseNumber !== undefined) data.caseNumber = caseNumber;
    if (lowStockThreshold !== undefined) data.lowStockThreshold = lowStockThreshold;

    if (Object.keys(data).length === 0) {
      alert("変更内容を入力してください。");
      return;
    }
    onSave(data);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl">
        <div className="border-b border-slate-100 p-4">
          <h3 className="text-lg font-bold text-slate-900">{selectedCount} 件の部品を一括編集</h3>
          <p className="mt-1 text-xs text-slate-500">入力した項目のみが更新されます。空欄の項目は変更されません。</p>
        </div>
        <div className="grid gap-4 p-4">
          <label className="grid gap-1.5">
            <span className="text-xs font-bold text-slate-700">カテゴリ</span>
            <select
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">変更なし</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5">
            <span className="text-xs font-bold text-slate-700">ステータス</span>
            <select
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              value={statusId}
              onChange={(e) => setStatusId(e.target.value === "none" ? "none" : e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">変更なし</option>
              <option value="none">未設定に変更</option>
              {statuses.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="grid gap-1.5">
              <span className="text-xs font-bold text-slate-700">メーカー</span>
              <input
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="変更なし"
                value={manufacturer ?? ""}
                onChange={(e) => setManufacturer(e.target.value)}
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-xs font-bold text-slate-700">フットプリント</span>
              <input
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="変更なし"
                value={footprint ?? ""}
                onChange={(e) => setFootprint(e.target.value)}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <label className="grid gap-1.5">
              <span className="text-xs font-bold text-slate-700">保管場所</span>
              <input
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="変更なし"
                value={locationName ?? ""}
                onChange={(e) => setLocationName(e.target.value)}
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-xs font-bold text-slate-700">ケース番号</span>
              <input
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="変更なし"
                value={caseNumber ?? ""}
                onChange={(e) => setCaseNumber(e.target.value)}
              />
            </label>
          </div>
          <label className="grid gap-1.5">
            <span className="text-xs font-bold text-slate-700">低在庫しきい値</span>
            <input
              type="number"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="変更なし"
              value={lowStockThreshold ?? ""}
              onChange={(e) => setLowStockThreshold(e.target.value ? Number(e.target.value) : undefined)}
            />
          </label>
        </div>
        <div className="flex items-center justify-end gap-3 rounded-b-xl bg-slate-50 p-4">
          <button className="btn px-4" onClick={onClose}>
            キャンセル
          </button>
          <button className="btn btn-primary px-6" onClick={handleSave}>
            一括更新を適用
          </button>
        </div>
      </div>
    </div>
  );
}
