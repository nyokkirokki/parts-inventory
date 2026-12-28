import { PhotoEditor } from "./PhotoEditor";
import type { PhotoChanges } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { AttributeDefinition, Category, PartAttribute, PartDetail, PartStatus, PartWriteInput, Tag } from "@shared/types";
import { Field, inputClass } from "../ui/Field";
import { apiClient } from "../../lib/api-client";
import { duplicateQuantity, invalidQuantity, quantity, splitQuantity } from "@shared/engineering";
import { readPartAttributes } from "@shared/part-attributes";

type PartFormProps = {
  categories: Category[];
  tags: Tag[];
  statuses: PartStatus[];
  initialPart?: PartDetail;
  onSubmit: (input: PartWriteInput) => Promise<void>;
};

const emptyAttribute: PartAttribute = { key: "", value: "", unit: "" };

function numericValue(value: string, fallback = 0): number {
  if (value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function PartForm({ categories, tags, statuses, initialPart, onSubmit }: PartFormProps) {
  const parents = categories.filter(category => category.parentId == null);
  const [photos, setPhotos] = useState<PhotoChanges>({});
  const [converting, setConverting] = useState(false);
  const [selectedId, setSelectedId] = useState(initialPart?.categoryId);
  const categoryId = selectedId ?? parents[0]?.id ?? 0;
  const parentId = categories.find(category => category.id === categoryId)?.parentId ?? categoryId;
  const children = categories.filter(category => category.parentId === parentId);
  const [statusId, setStatusId] = useState<number | "">(initialPart?.statusId ?? "");
  const [modelNumber, setModelNumber] = useState(initialPart?.modelNumber ?? "");
  const [name, setName] = useState(initialPart?.name ?? "");
  const [description, setDescription] = useState(initialPart?.description ?? "");
  const [manufacturer, setManufacturer] = useState(initialPart?.manufacturer ?? "");
  const [footprint, setFootprint] = useState(initialPart?.footprint ?? "");
  const [stockQuantity, setStockQuantity] = useState(String(initialPart?.stockQuantity ?? 0));
  const [price, setPrice] = useState(initialPart?.price == null ? "" : String(initialPart.price));
  const [locationName, setLocationName] = useState(initialPart?.locationName ?? "");
  const [caseNumber, setCaseNumber] = useState(initialPart?.caseNumber ?? "");
  const [purchaseUrl, setPurchaseUrl] = useState(initialPart?.purchaseUrl ?? "");
  const [datasheetUrl, setDatasheetUrl] = useState(initialPart?.datasheetUrl ?? "");
  const [memo, setMemo] = useState(initialPart?.memo ?? "");
  const [lowStockThreshold, setLowStockThreshold] = useState(String(initialPart?.lowStockThreshold ?? 0));
  const [attributes, setAttributes] = useState<PartAttribute[]>(() =>
    initialPart ? readPartAttributes(initialPart).map(a => ({ ...a, label: a.label || null })) : [emptyAttribute]
  );
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>(initialPart?.tags.map((tag) => tag.id) ?? []);
  const [newTags, setNewTags] = useState("");
  const [alternatives, setAlternatives] = useState<string[]>(initialPart?.alternatives?.map((a) => a.text) ?? []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [draftError, setDraftError] = useState("");

  // Category attribute definitions
  const [attrDefs, setAttrDefs] = useState<AttributeDefinition[]>([]);
  const [loadedCategoryId, setLoadedCategoryId] = useState<number | null>(null);
  const [attributeError, setAttributeError] = useState("");
  const [retryDefinitions, setRetryDefinitions] = useState(0);
  const definitionsReady = loadedCategoryId === categoryId;
  const conflict = duplicateQuantity(attributes);
  const definedKeys = new Set(attrDefs.map(d => d.key));

  // Keep a single draft keyed by attribute key. Changing category never resets
  // the values; fields not defined in the new category remain free attributes.
  useEffect(() => {
    let active = true;
    setLoadedCategoryId(null);
    setAttributeError("");
    setAttrDefs([]);
    if (categoryId) apiClient.listCategoryAttributes(categoryId).then(defs => {
      if (!active) return;
      setAttrDefs(defs);
      setLoadedCategoryId(categoryId);
    }).catch(() => {
      if (active) setAttributeError("仕様項目の取得に失敗しました。入力値を保持しています。再取得してください。");
    });
    return () => { active = false; };
  }, [categoryId, retryDefinitions]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!definitionsReady || converting || isSubmitting) return;
    setSaveError("");
    setDraftError("");
    const draft = attributes.filter(a => a.key.trim() && a.value.trim());
    if (new Set(draft.map(a => a.key.trim())).size !== draft.length) {
      setDraftError("仕様項目のキーが重複しています。重複を解消してから保存してください。");
      return;
    }
    const previous = initialPart ? readPartAttributes(initialPart) : [];
    const duplicate = duplicateQuantity(draft, previous);
    if (duplicate) {
      setDraftError(duplicate + " が重複しています。追加の特性と定義済みの欄を確認してください。");
      return;
    }
    const submittedAttributes: PartAttribute[] = [];
    for (const a of draft) {
      const key = a.key.trim();
      const def = attrDefs.find(d => d.key === key);
      if (previous.some(b => b.key === key && b.value === a.value && b.unit === a.unit)) {
        submittedAttributes.push(a);
        continue;
      }
      const candidate = {key, label:def?.label ?? a.label, value:a.value,
        unit:a.unit ?? def?.unit ?? "", normalizedValue:a.normalizedValue};
      if (invalidQuantity(candidate, previous, def?.dataType === "number")) {
        setDraftError((def?.label || a.key) + " の数値・接頭語と単位を確認してください。例: 22u と F、4.7 と kΩ");
        return;
      }
      submittedAttributes.push(splitQuantity(candidate));
    }
    setIsSubmitting(true);
    try {
      await onSubmit({
        ...(initialPart?.id ? { editRevision: initialPart.editRevision } : {}),
        ...(Object.keys(photos).length ? { photos } : {}),
        categoryId,
        modelNumber,
        name: name.trim() || modelNumber.trim(),
        description,
        manufacturer,
        footprint,
        stockQuantity: numericValue(stockQuantity),
        price: price.trim() === "" ? null : numericValue(price),
        locationName,
        caseNumber,
        purchaseUrl,
        datasheetUrl,
        memo,
        lowStockThreshold: numericValue(lowStockThreshold),
        statusId: statusId === "" ? null : statusId,
        attributes: submittedAttributes,
        tagIds: selectedTagIds,
        tagNames: newTags.split(",").map((tag) => tag.trim()).filter(Boolean),
        alternatives: alternatives.map((s) => s.trim()).filter(Boolean),
      });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "保存に失敗しました。入力内容は保持されています。");
    } finally {
      setIsSubmitting(false);
    }
  }

  function updateAttribute(index: number, patch: Partial<PartAttribute>) {
    setAttributes((current) => current.map((attribute, i) => (i === index ? { ...attribute, ...patch, normalizedValue: undefined } : attribute)));
  }

  function updateDefinedValue(def: AttributeDefinition, patch: Partial<PartAttribute>) {
    setAttributes(current => {
      const i = current.findIndex(a => a.key === def.key);
      if (i >= 0) return current.map((a,j) => j === i ? {...a,...patch,normalizedValue:undefined} : a);
      return [...current,{key:def.key,label:def.label,value:"",unit:def.unit ?? "",...patch}];
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <section className="grid gap-3 rounded-md border border-slate-200 bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="親カテゴリ">
            <select className={inputClass} value={parentId} onChange={event => setSelectedId(Number(event.target.value))}>
              {parents.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="子カテゴリ">
            <select
              className={inputClass}
              value={categoryId}
              disabled={children.length === 0}
              onChange={event => setSelectedId(Number(event.target.value))}
            >
              <option value={parentId}>{children.length ? "親カテゴリに直接登録" : "子カテゴリなし"}</option>
              {children.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="型番">
            <input className={inputClass} value={modelNumber} onChange={(event) => setModelNumber(event.target.value)} required />
          </Field>
          <Field label="部品名">
            <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} placeholder="例：抵抗 10kΩ" />
          </Field>
          <PhotoEditor saved={initialPart?.id ? initialPart.photoVersions : undefined}
            changes={photos} onChange={setPhotos} disabled={isSubmitting} onBusy={setConverting} />
          <Field label="ステータス">
            <select className={inputClass} value={statusId} onChange={(event) => setStatusId(event.target.value ? Number(event.target.value) : "")}>
              <option value="">未設定</option>
              {statuses.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="説明">
          <input className={inputClass} value={description ?? ""} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="メーカー">
            <input className={inputClass} value={manufacturer ?? ""} onChange={(event) => setManufacturer(event.target.value)} />
          </Field>
          <Field label="フットプリント">
            <input className={inputClass} value={footprint ?? ""} onChange={(event) => setFootprint(event.target.value)} />
          </Field>
          <Field label="保管場所">
            <input className={inputClass} value={locationName ?? ""} onChange={(event) => setLocationName(event.target.value)} placeholder="例: 棚A-01" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="在庫数">
            <input className={inputClass} type="number" inputMode="numeric" min={0} value={stockQuantity} onChange={(event) => setStockQuantity(event.target.value)} placeholder="例: 120" />
          </Field>
          <Field label="価格">
            <input className={inputClass} type="number" inputMode="decimal" min={0} step="0.0001" value={price} onChange={(event) => setPrice(event.target.value)} placeholder="例: 12.3456" />
          </Field>
          <Field label="低在庫しきい値">
            <input className={inputClass} type="number" inputMode="numeric" min={0} value={lowStockThreshold} onChange={(event) => setLowStockThreshold(event.target.value)} placeholder="例: 10" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="購入先URL">
            <input className={inputClass} value={purchaseUrl ?? ""} onChange={(event) => setPurchaseUrl(event.target.value)} />
          </Field>
          <Field label="データシートURL">
            <input className={inputClass} value={datasheetUrl ?? ""} onChange={(event) => setDatasheetUrl(event.target.value)} />
          </Field>
        </div>
        <Field label="ケース番号">
          <input className={inputClass} value={caseNumber ?? ""} onChange={(event) => setCaseNumber(event.target.value)} />
        </Field>
        <Field label="メモ">
          <textarea className={inputClass} rows={4} value={memo} onChange={(event) => setMemo(event.target.value)} />
        </Field>
      </section>

      <section className="grid gap-3 rounded-md border border-slate-200 bg-white p-4">
        <h2 className="font-semibold text-slate-950">仕様・電気的特性</h2>

        {!definitionsReady && <p role="status" className="text-sm text-slate-500">仕様項目を取得中、または再取得待ちです。</p>}
        {conflict && !draftError && <p role="status" className="text-sm text-app-danger">{conflict} が複数あります。値を変更するときは重複を解消してください。</p>}
        {attrDefs.some(d => quantity(d.key)) && <p className="text-xs text-slate-500">接頭語は値か単位のどちらかに入力できます（例: 22u と F、4.7 と kΩ）。M はメガ、m はミリです。</p>}
        {draftError && <p role="alert" className="text-sm text-app-danger">{draftError}</p>}
        {attributeError && <div role="alert" className="text-sm text-app-danger">{attributeError} <button type="button" className="underline" onClick={() => setRetryDefinitions(n=>n+1)}>再取得</button></div>}
        {definitionsReady && attrDefs.length > 0 && (
          <div className="grid gap-2">
            {attrDefs.map((def) => (
              <div key={def.key} className="grid gap-2 sm:grid-cols-3">
                <div className="flex items-center text-sm text-slate-700">
                  <span className="font-medium">{def.label}</span>
                  <span className="ml-1 text-xs text-slate-400">({def.key})</span>
                </div>
                <input
                  className={inputClass}
                  type={def.dataType === "number" && !quantity(def.key) ? "number" : "text"}
                  step={def.dataType === "number" && !quantity(def.key) ? "any" : undefined}
                  placeholder={`値を入力`}
                  value={attributes.find(a=>a.key===def.key)?.value ?? ""}
                  onChange={(e) => updateDefinedValue(def, { value: e.target.value })}
                />
                <input
                  className={inputClass}
                  placeholder="単位"
                  value={attributes.find(a=>a.key===def.key)?.unit ?? def.unit ?? ""}
                  onChange={(e) => updateDefinedValue(def, { unit: e.target.value })}
                />
              </div>
            ))}
          </div>
        )}

        {attrDefs.length > 0 && attributes.length > 0 && (
          <div className="border-t border-slate-200 pt-3">
            <p className="mb-2 text-xs text-slate-500">追加の特性（自由入力）</p>
          </div>
        )}

        {attributes.map((attribute, index) => definedKeys.has(attribute.key) ? null : (
          <AttributeRow
            key={index}
            attribute={attribute}
            onChange={(patch) => updateAttribute(index, patch)}
            onRemove={() => setAttributes((current) => current.filter((_, i) => i !== index))}
          />
        ))}
        <button type="button" className="rounded-md border border-slate-300 px-3 py-2 text-sm" onClick={() => setAttributes((current) => [...current, emptyAttribute])}>
          特性を追加
        </button>
      </section>

      <section className="grid gap-3 rounded-md border border-slate-200 bg-white p-4">
        <h2 className="font-semibold text-slate-950">タグ</h2>
        <div className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <label key={tag.id} className="flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={selectedTagIds.includes(tag.id)}
                onChange={(event) =>
                  setSelectedTagIds((current) =>
                    event.target.checked ? [...current, tag.id] : current.filter((id) => id !== tag.id),
                  )
                }
              />
              {tag.name}
            </label>
          ))}
        </div>
        <Field label="新規タグ（カンマ区切り）">
          <input className={inputClass} value={newTags} onChange={(event) => setNewTags(event.target.value)} />
        </Field>
      </section>

      <section className="grid gap-3 rounded-md border border-slate-200 bg-white p-4">
        <h2 className="font-semibold text-slate-950">代替候補</h2>
        <p className="text-xs text-slate-500">替えがきく部品の型番や部品名を入力します。登録済みの部品と一致すると詳細へのリンクを表示します。</p>
        {alternatives.map((value, index) => (
          <AlternativeRow
            key={index}
            value={value}
            currentPartId={initialPart?.id}
            onChange={(next) => setAlternatives((current) => current.map((v, i) => (i === index ? next : v)))}
            onRemove={() => setAlternatives((current) => current.filter((_, i) => i !== index))}
          />
        ))}
        <button type="button" className="rounded-md border border-slate-300 px-3 py-2 text-sm" onClick={() => setAlternatives((current) => [...current, ""])}>
          候補を追加
        </button>
      </section>

      {saveError && <p role="alert" className="text-sm text-app-danger">{saveError}</p>}
      <button disabled={isSubmitting || converting || !definitionsReady} className="rounded-md bg-slate-900 px-4 py-3 font-medium text-white disabled:opacity-60">
        保存
      </button>
    </form>
  );
}

type AlternativeRowProps = {
  value: string;
  currentPartId?: number;
  onChange: (value: string) => void;
  onRemove: () => void;
};

function AlternativeRow({ value, currentPartId, onChange, onRemove }: AlternativeRowProps) {
  const [matchId, setMatchId] = useState<number | null>(null);

  // デバウンスして既存部品との完全一致（型番/部品名）を探し、リンクを表示する。
  useEffect(() => {
    const text = value.trim();
    if (!text) {
      setMatchId(null);
      return;
    }
    const timer = setTimeout(() => {
      apiClient
        .listParts(new URLSearchParams({ q: text, pageSize: "5", archived: "all" }))
        .then(({ items }) => {
          const hit = items.find((p) => (p.modelNumber === text || p.name === text) && p.id !== currentPartId);
          setMatchId(hit?.id ?? null);
        })
        .catch(() => setMatchId(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [value, currentPartId]);

  return (
    <div className="grid gap-1">
      <div className="flex gap-2">
        <input
          className={inputClass}
          placeholder="型番または部品名"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button type="button" className="rounded-md border px-3" onClick={onRemove}>
          削除
        </button>
      </div>
      {matchId !== null && (
        <p className="text-xs text-slate-500">
          登録済み →{" "}
          <Link to={`/parts/${matchId}`} target="_blank" className="text-app-link underline">
            詳細
          </Link>
        </p>
      )}
    </div>
  );
}

type AttributeRowProps = {
  attribute: PartAttribute;
  onChange: (patch: Partial<PartAttribute>) => void;
  onRemove: () => void;
};

function AttributeRow({ attribute, onChange, onRemove }: AttributeRowProps) {
  const [suggestions, setSuggestions] = useState<{ value: string; unit: string | null; count: number }[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastFetchedKey = useRef("");

  function fetchSuggestions(key: string) {
    if (!key || key === lastFetchedKey.current) {
      if (key) setShowSuggestions(true);
      return;
    }
    lastFetchedKey.current = key;
    apiClient.listAttributeValues(key).then((data) => {
      setSuggestions(data);
      setShowSuggestions(true);
    });
  }

  function selectSuggestion(suggestion: { value: string; unit: string | null }) {
    onChange({ value: suggestion.value, unit: suggestion.unit ?? "" });
    setShowSuggestions(false);
  }

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div ref={containerRef} className="grid gap-2 sm:grid-cols-3">
      <input className={inputClass} placeholder="項目名（例: 周波数、電圧、インターフェース）" required={attribute.label != null && !!attribute.value.trim()} value={attribute.label ?? attribute.key}
        onChange={event => onChange(attribute.label != null
          ? { label: event.target.value }
          : { key: event.target.value })} />
      <div className="relative">
        <input
          className={inputClass}
          placeholder="値（例: 2.4、3.3）"
          value={attribute.value}
          onChange={(event) => onChange({ value: event.target.value })}
          onFocus={() => fetchSuggestions(attribute.key)}
        />
        {showSuggestions && suggestions.length > 0 && (
          <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-48 overflow-auto rounded border border-slate-200 bg-white shadow-lg">
            {suggestions.map((s) => (
              <li key={`${s.value}-${s.unit}`}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-slate-50"
                  onClick={() => selectSuggestion(s)}
                >
                  <span>{s.value}{s.unit ? ` ${s.unit}` : ""}</span>
                  <span className="text-xs text-slate-400">{s.count}件</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex gap-2">
        <input className={inputClass} placeholder="単位（例: GHz、V）" value={attribute.unit ?? ""} onChange={(event) => onChange({ unit: event.target.value })} />
        <button type="button" className="rounded-md border px-3" onClick={onRemove}>
          削除
        </button>
      </div>
    </div>
  );
}
