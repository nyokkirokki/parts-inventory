import { useId, useMemo, useState } from "react";
import type { Category } from "@shared/types";

type Props = {
  categories: Category[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  isLoading?: boolean;
};

export function CategorySidebar({ categories, selectedId, onSelect, isLoading = false }: Props) {
  const panelId = useId();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const { roots, childrenByParent } = useMemo(() => {
    const roots: Category[] = [];
    const childrenByParent = new Map<number, Category[]>();
    for (const category of categories) {
      if (category.parentId == null) roots.push(category);
      else {
        const children = childrenByParent.get(category.parentId) ?? [];
        children.push(category);
        childrenByParent.set(category.parentId, children);
      }
    }
    return { roots, childrenByParent };
  }, [categories]);

  const selected = categories.find((category) => String(category.id) === selectedId);
  const selectedParentId = selected?.parentId ?? selected?.id;

  function choose(id: string, parentId?: number) {
    if (parentId !== undefined) setExpanded((current) => ({ ...current, [parentId]: true }));
    onSelect(id);
  }

  const buttonClass = (active: boolean) => [
    "min-w-0 rounded px-2 py-1.5 text-left text-xs leading-relaxed [overflow-wrap:anywhere]",
    active ? "bg-app-soft font-semibold text-app-link" : "text-slate-700 hover:bg-slate-100",
  ].join(" ");

  return (
    <aside className="min-w-0 panel-card p-2 lg:sticky lg:top-16">
      <button type="button" className="flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-sm font-semibold lg:hidden"
        aria-expanded={mobileOpen} aria-controls={panelId} onClick={() => setMobileOpen((open) => !open)}>
        <span>カテゴリ一覧</span>
        <span aria-hidden="true">{mobileOpen ? "▾" : "▸"}</span>
      </button>
      <h2 className="hidden px-2 pb-2 pt-1 text-sm font-semibold lg:block">カテゴリ一覧</h2>
      <nav id={panelId} aria-label="カテゴリ一覧" className={`${mobileOpen ? "block" : "hidden"} lg:block lg:max-h-[calc(100vh-110px)] lg:overflow-y-auto`}>
        <button type="button" className={`w-full ${buttonClass(selectedId === null || selectedId === "")}`} aria-pressed={!selectedId} onClick={() => choose("")}>
          全カテゴリ
        </button>
        {roots.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">{isLoading ? "読み込み中…" : "カテゴリがありません。"}</p>}
        <ul className="mt-1 space-y-0.5">
          {roots.map((parent) => {
            const children = childrenByParent.get(parent.id) ?? [];
            const hasChildren = children.length > 0;
            const open = expanded[parent.id] ?? selectedParentId === parent.id;
            const childListId = `${panelId}-${parent.id}`;
            return (
              <li key={parent.id}>
                <div className="flex items-start gap-1">
                  {hasChildren ? (
                    <button type="button" className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-100"
                      aria-label={`${parent.name}の子カテゴリを${open ? "閉じる" : "開く"}`}
                      aria-expanded={open} aria-controls={childListId}
                      onClick={() => setExpanded((current) => ({ ...current, [parent.id]: !open }))}>
                      <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                    </button>
                  ) : <span className="size-7 shrink-0" aria-hidden="true" />}
                  <button type="button" className={`flex-1 ${buttonClass(selectedId === String(parent.id))}`}
                    aria-pressed={selectedId === String(parent.id)}
                    title={hasChildren ? `${parent.name}のすべての部品` : parent.name}
                    onClick={() => choose(String(parent.id), hasChildren ? parent.id : undefined)}>
                    {parent.name}
                  </button>
                </div>
                {hasChildren && (
                  <ul id={childListId} hidden={!open} className="ml-4 border-l border-slate-200 pl-3">
                    {children.map((child) => (
                      <li key={child.id}>
                        <button type="button" className={`w-full ${buttonClass(selectedId === String(child.id))}`}
                          aria-pressed={selectedId === String(child.id)} onClick={() => choose(String(child.id), parent.id)}>
                          {child.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
