import { useState } from "react";
import type { CategoryListHeader } from "@shared/types";
import { engineeringValue, quantity } from "@shared/engineering";

type SpecFilterOperator = "eq" | "contains" | "gte" | "gt" | "lte" | "lt";
type SpecFilterValue = string | number | { op: SpecFilterOperator; val: string | number };
const numberSpecFilterOperators: SpecFilterOperator[] = ["eq", "gte", "gt", "lte", "lt"];
const textSpecFilterOperators: SpecFilterOperator[] = ["eq", "contains", "gte", "gt", "lte", "lt"];
function parseSpecFilters(raw: string | null): Record<string, SpecFilterValue> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, SpecFilterValue>;
  } catch {
    return {};
  }
}

function readSpecFilterValue(raw: SpecFilterValue | undefined): { op: SpecFilterOperator; val: string } {
  if (raw && typeof raw === "object" && "op" in raw) {
    return { op: raw.op, val: String(raw.val ?? "") };
  }
  return { op: "eq", val: String(raw ?? "") };
}

type Props = {
  headers: CategoryListHeader[];
  value: string | null;
  onChange: (value: string) => void;
};

export function PartSpecFilters({ headers, value, onChange }: Props) {
  const [specFilterErrors, setSpecFilterErrors] = useState<Record<string, string>>({});
  const attrs = parseSpecFilters(value);
  const specs = headers.filter(header => header.attributeDefinition);
  if (!specs.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
      <span className="font-medium text-slate-700">仕様フィルタ:</span>
      {specs.map(header => {
        const ad = header.attributeDefinition!;

        const raw = attrs[ad.key];
        const isNumber = ad.dataType === "number";
        const validOps = isNumber ? numberSpecFilterOperators : textSpecFilterOperators;
        const current = readSpecFilterValue(raw);
        const currentOp = validOps.includes(current.op) ? current.op : "eq";
        const currentVal = current.val;

        function setFilter(op: SpecFilterOperator, val: string) {
          const isComparison = op !== "eq" && op !== "contains";
          const invalid = !!val && isComparison && (quantity(ad.key)
            ? engineeringValue(ad.key, val) === null : !Number.isFinite(Number(val.trim())));
          setSpecFilterErrors((prev) => {
            const next = { ...prev };
            if (invalid) next[ad.key] = "比較条件には数値を入力してください";
            else delete next[ad.key];
            return next;
          });
          const nextAttrs = { ...attrs };
          if (val) {
            nextAttrs[ad.key] = op === "eq" ? val : { op, val };
          } else {
            delete nextAttrs[ad.key];
          }
          onChange(Object.keys(nextAttrs).length > 0 ? JSON.stringify(nextAttrs) : "");
        }

        const fieldError = specFilterErrors[ad.key];
        return (
          <div key={ad.id} className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1">
              <label className="text-slate-500">{header.label}</label>
              <select
                className="h-6 rounded border border-slate-300 px-0.5 text-[10px]"
                value={currentOp}
                onChange={(e) => setFilter(e.target.value as SpecFilterOperator, currentVal)}
              >
                <option value="eq">等しい (=)</option>
                <option value="gte">以上 (≥)</option>
                <option value="gt">より大きい ({">"})</option>
                <option value="lte">以下 (≤)</option>
                <option value="lt">未満 ({"<"})</option>
                {!isNumber && <option value="contains">含む</option>}
              </select>
              <input
                className={`h-6 w-20 rounded border px-1 text-[10px] ${fieldError ? "border-red-500" : "border-slate-300"}`}
                placeholder={quantity(ad.key)?.base === "F" ? "例: 22uF" : "値..."}
                value={currentVal}
                onChange={(e) => setFilter(currentOp, e.target.value)}
              />
            </div>
            {fieldError && <span className="text-[10px] text-red-600">{fieldError}</span>}
          </div>
        );
      })}
    </div>
  );
}
