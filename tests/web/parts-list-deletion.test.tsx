// @vitest-environment jsdom
import { AccessContext } from "../../src/web/lib/access";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttributeDefinition, CategoryListHeader, PartSummary } from "../../src/shared/types";
import { PartsListPage } from "../../src/web/routes/PartsListPage";
import { apiClient } from "../../src/web/lib/api-client";

vi.mock("../../src/web/lib/api-client", () => ({
  apiClient: {
    peekList: vi.fn(), peekCategories: vi.fn(), listParts: vi.fn(), listCategories: vi.fn(), listCategoryHeaders: vi.fn(),
    listTags: vi.fn(), listStatuses: vi.fn(), getPartsStats: vi.fn(), deletePart: vi.fn(),
    permanentlyDeletePart: vi.fn(), restorePart: vi.fn(), bulkArchiveParts: vi.fn(), bulkUpdateParts: vi.fn(),
  },
}));

const part = (id: number): PartSummary => ({
  id, categoryId: 1, categoryName: "IC", categorySlug: "ic", modelNumber: `Part-${id}`, name: `Part-${id}`,
  stockQuantity: 2, lowStockThreshold: 0, searchText: "", createdAt: "2026-01-01", updatedAt: "2026-01-01",
  attributes: [], tags: [],
});
function LocationProbe() {
  const { search } = useLocation();
  return <output data-testid="location">{search}</output>;
}
function mount(url: string, role: "admin" | "editor" | "viewer" = "admin") {
  render(<AccessContext.Provider value={role}><MemoryRouter initialEntries={[url]}><PartsListPage /><LocationProbe /></MemoryRouter></AccessContext.Provider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(apiClient.listCategories).mockResolvedValue([{ id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" }]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([]);
  vi.mocked(apiClient.listTags).mockResolvedValue([]);
  vi.mocked(apiClient.listStatuses).mockResolvedValue([]);
  vi.mocked(apiClient.getPartsStats).mockResolvedValue({ totalValue: 0, totalStock: 2, count: 1, valuedCount: 0 });
});
afterEach(cleanup);
describe("parts list deletion", () => {
  it("reloads and clamps the last page while preserving category filter", async () => {
    let deleted = false;
    vi.mocked(apiClient.listParts).mockImplementation(async (params) => {
      const page = Number(params.get("page") ?? "1");
      const pageSize = Number(params.get("pageSize") ?? "50");
      return { items: page === 2 ? (deleted ? [] : [part(51)]) : [part(1)], total: deleted ? 50 : 51, page, pageSize };
    });
    vi.mocked(apiClient.deletePart).mockImplementation(async () => { deleted = true; return { ok: true }; });
    mount("/parts?page=2&pageSize=50&categoryId=1");
    const buttons = await screen.findAllByRole("button", { name: /^削除$/ });
    fireEvent.click(buttons[0]);
    await waitFor(() => {
      const params = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
      expect(params.get("page")).toBeNull();
      expect(params.get("categoryId")).toBe("1");
    });
    expect(apiClient.deletePart).toHaveBeenCalledWith(51);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Part-1" }).length).toBeGreaterThan(0));
  });
  it("preserves the row and reports the API error when deletion fails", async () => {
    vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
    vi.mocked(apiClient.deletePart).mockRejectedValue(new Error("関連データの制約"));
    mount("/parts?categoryId=1");
    const buttons = await screen.findAllByRole("button", { name: /^削除$/ });
    fireEvent.click(buttons[0]);
    expect((await screen.findByRole("alert")).textContent).toContain("関連データの制約");
    expect(screen.getAllByRole("button", { name: /^削除$/ }).length).toBeGreaterThan(0);
  });
});

it("shows parent / child in both desktop and mobile part rows", async () => {
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [{ ...part(1), categoryId: 2, categoryName: "DCDCコンバータ", categoryParentName: "IC" }], total: 1, page: 1, pageSize: 50 });
  mount("/parts");
  await waitFor(() => expect(screen.getAllByText("IC / DCDCコンバータ").length).toBeGreaterThanOrEqual(2));
  expect(screen.getAllByTitle("IC / DCDCコンバータ")).toHaveLength(2);
});

it("uses the existing category filter when selecting from the sidebar", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 100, page: 2, pageSize: 50 });
  mount("/parts?page=2&categoryId=1&q=test");
  const child = await screen.findByRole("button", { name: "DCDCコンバータ" });
  fireEvent.click(child);
  await waitFor(() => {
    const params = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
    expect(params.get("categoryId")).toBe("2");
    expect(params.get("page")).toBeNull();
    expect(params.get("q")).toBe("test");
  });
});

function specHeader(categoryId: number, id: number, label: string, isVisible = true): CategoryListHeader {
  const attributeDefinition: AttributeDefinition = {
    id, categoryId, key: "spec_" + id, label, dataType: "text",
    isSearchable: true, sortOrder: id, createdAt: "", updatedAt: "",
  };
  return { id, categoryId, attributeDefinitionId: id, attributeDefinition, label, sortOrder: id, isVisible };
}
function builtinHeader(categoryId: number, label: string, isVisible = true): CategoryListHeader {
  return { categoryId, fieldKey: "modelNumber", label, sortOrder: 0, isVisible };
}
it("uses only the selected category's visible configured columns and preserves parent/child filtering", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 3, name: "抵抗", slug: "resistor", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockImplementation(async id => {
    if (id === 1) return [builtinHeader(1, "親の型番"), specHeader(1, 11, "親専用仕様"), specHeader(1, 12, "非表示の親仕様", false)];
    if (id === 2) return [builtinHeader(2, "子の型番"), specHeader(2, 21, "子専用仕様"), specHeader(2, 22, "非表示の子仕様", false)];
    return [];
  });
  vi.mocked(apiClient.listParts).mockImplementation(async params => ({
    items: [{ ...part(1), categoryId: 2, categoryName: "DCDCコンバータ", categoryParentName: "IC" }],
    total: 1, page: Number(params.get("page") ?? "1"), pageSize: Number(params.get("pageSize") ?? "50"),
  }));
  mount("/parts?categoryId=1");
  await screen.findByRole("columnheader", { name: /親専用仕様/ });
  expect(screen.getByRole("columnheader", { name: /親の型番/ })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: /非表示の親仕様|子専用仕様|メーカー/ })).toBeNull();
  expect(apiClient.listCategoryHeaders).not.toHaveBeenCalledWith(2);
  fireEvent.click(screen.getByRole("button", { name: "DCDCコンバータ" }));
  await screen.findByRole("columnheader", { name: /子専用仕様/ });
  expect(screen.getByRole("columnheader", { name: /子の型番/ })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: /親専用仕様|非表示の子仕様/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^IC$/ }));
  await screen.findByRole("columnheader", { name: /親専用仕様/ });
  expect(screen.queryByRole("columnheader", { name: /子専用仕様/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "抵抗" }));
  await screen.findByRole("columnheader", { name: /メーカー/ });
  expect(screen.queryByRole("columnheader", { name: /親専用仕様|子専用仕様/ })).toBeNull();
});
it("keeps default columns for an unconfigured parent without inheriting child headers", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockImplementation(async id => id === 2 ? [specHeader(2, 21, "子専用仕様")] : []);
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts?categoryId=1");
  await screen.findByRole("columnheader", { name: /メーカー/ });
  expect(screen.queryByRole("columnheader", { name: /子専用仕様/ })).toBeNull();
  expect(apiClient.listCategoryHeaders).not.toHaveBeenCalledWith(2);
});

it("shows parent and child specification values and toggles mixed-category sorting", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    {...base,id:1,name:"抵抗",slug:"resistor"},
    {...base,id:2,parentId:1,name:"表面実装抵抗",slug:"smd"},
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([builtinHeader(1,"型番"),specHeader(1,11,"パッケージ")]);
  const rows: PartSummary[] = [
    {...part(1),attributeValues:[{id:1,partId:1,attributeDefinitionId:11,key:"spec_11",label:"パッケージ",valueText:"1206",displayValue:"1206"}]},
    {...part(2),categoryId:2,attributeValues:[{id:2,partId:2,attributeDefinitionId:22,key:"spec_11",label:"パッケージ",valueText:"0603",displayValue:"0603"}]},
    {...part(3),attributes:[{key:"spec_11",value:"0805"}]},
    part(4),
  ];
  vi.mocked(apiClient.listParts).mockImplementation(async params => ({items:params.get("sort")==="mixed_attr_11" ? (params.get("direction")==="asc" ? [rows[1],rows[2],rows[0],rows[3]] : [rows[0],rows[2],rows[1],rows[3]]) : rows,total:4,page:1,pageSize:50}));
  mount("/parts?categoryId=1");
  const heading = await screen.findByRole("columnheader",{name:/パッケージ/});
  const order = () => within(screen.getByRole("table")).getAllByRole("link",{name:/^Part-/}).map(el=>el.textContent);
  const table = within(screen.getByRole("table"));
  expect(table.getByText("0603")).toBeTruthy();
  expect(table.getByText("0805")).toBeTruthy();
  fireEvent.click(within(heading).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-2","Part-3","Part-1","Part-4"]));
  fireEvent.click(within(screen.getByRole("columnheader",{name:/パッケージ/})).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-1","Part-3","Part-2","Part-4"]));
  fireEvent.click(within(screen.getByRole("columnheader",{name:/パッケージ/})).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-1","Part-2","Part-3","Part-4"]));
});

it("clears selected inventory when switching categories",async()=>{
  const base={sortOrder:0,createdAt:"",updatedAt:""};
  vi.mocked(apiClient.listCategories).mockResolvedValue([{...base,id:1,name:"IC",slug:"ic"},{...base,id:2,name:"抵抗",slug:"r"}]);
  vi.mocked(apiClient.listParts).mockImplementation(async params=>({items:[part(Number(params.get("categoryId"))||1)],total:1,page:1,pageSize:50}));
  mount("/parts?categoryId=1");
  await waitFor(()=>expect(within(screen.getByRole("table")).getByRole("link",{name:"Part-1"})).toBeTruthy());
  const boxes=within(screen.getByRole("table")).getAllByRole("checkbox");
  fireEvent.click(boxes[boxes.length-1]);
  fireEvent.click(screen.getByRole("button",{name:"抵抗"}));
  await waitFor(()=>expect(within(screen.getByRole("table")).getByRole("link",{name:"Part-2"})).toBeTruthy());
  expect(within(screen.getByRole("table")).getAllByRole("checkbox").every(box=>!(box as HTMLInputElement).checked)).toBe(true);
});

it("keeps the category's saved order across reloads despite stale browser order", async () => {
  localStorage.setItem("electronicsInventory.partsList.columnOrder.v2", JSON.stringify({"category:1":["attr_spec_11","actions","modelNumber"]}));
  vi.mocked(apiClient.listCategories).mockResolvedValue([{id:1,name:"IC",slug:"ic",sortOrder:0,createdAt:"",updatedAt:""}]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([builtinHeader(1,"型番"), specHeader(1,11,"実装形態")]);
  vi.mocked(apiClient.listParts).mockResolvedValue({items:[part(1)],total:1,page:1,pageSize:50});
  for(let i=0;i<2;i++){
    mount("/parts?categoryId=1");
    const spec=await screen.findByRole("columnheader",{name:/実装形態/});
    const model=screen.getByRole("columnheader",{name:/型番/});
    expect(model.compareDocumentPosition(spec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(spec.draggable).toBe(false);
    fireEvent.click(screen.getByRole("button",{name:"表示列"}));
    expect(screen.getByRole("link",{name:"カテゴリ設定で並び替える"}).getAttribute("href")).toBe("/categories/1/settings");
    cleanup();
  }
});

it.each(["viewer", "editor"] as const)("hides restricted actions for %s", async role => {
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts", role);
  await screen.findAllByRole("link", {name:"Part-1"});
  expect(screen.queryByRole("button", {name:"削除"})).toBeNull();
  expect(screen.queryByRole("link", {name:"エクスポート"})).toBeNull();
  expect(screen.queryAllByRole("link", {name:"編集"}).length > 0).toBe(role === "editor");
});

describe("part actions on desktop and mobile", () => {
  it.each(["viewer", "editor", "admin"] as const)("applies the same permissions to both layouts for %s", async role => {
    vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
    mount("/parts", role);
    const card = await screen.findByRole("article");
    const row = screen.getByRole("row", { name: /Part-1/ });
    for (const container of [row, card]) {
      const controls = within(container);
      expect(controls.getByRole("link", { name: "詳細" }).getAttribute("href")).toBe("/parts/1");
      expect(!!controls.queryByRole("link", { name: "編集" })).toBe(role !== "viewer");
      expect(!!controls.queryByRole("button", { name: "複製" })).toBe(role !== "viewer");
      expect(!!controls.queryByRole("button", { name: "削除" })).toBe(role === "admin");
    }
  });
});

it("stops column resizing on mouseup and when leaving the list mid-drag", async () => {
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts");
  await screen.findByRole("article");
  const handle = document.querySelector("th .cursor-col-resize")!;
  const listen = vi.spyOn(document, "addEventListener");
  try {
    function startDrag() {
      listen.mockClear();
      fireEvent.mouseDown(handle, { clientX: 10 });
      const options = listen.mock.calls.find(([event]) => event === "mousemove")?.[2] as AddEventListenerOptions;
      expect(options.signal?.aborted).toBe(false);
      return options.signal!;
    }
    const first = startDrag();
    fireEvent.mouseUp(document);
    expect(first.aborted).toBe(true);
    const second = startDrag();
    cleanup();
    expect(second.aborted).toBe(true);
  } finally {
    listen.mockRestore();
  }
});

it("starts ordinary category results and headers before category metadata resolves", async () => {
  let finish!: (value: Awaited<ReturnType<typeof apiClient.listCategories>>) => void;
  vi.mocked(apiClient.listCategories).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts?categoryId=1");
  expect(apiClient.listParts).toHaveBeenCalledTimes(1);
  expect(apiClient.listCategoryHeaders).toHaveBeenCalledWith(1);
  finish([]);
  await screen.findByRole("article");
});

it("does not query an invalid specification filter before checking parent categories", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { ...base, id: 1, name: "IC", slug: "ic" },
    { ...base, id: 2, name: "RF", slug: "rf", parentId: 1 },
  ]);
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts?categoryId=1&attrs=old&page=3");
  await screen.findByRole("article");
  expect(apiClient.listParts).toHaveBeenCalledTimes(1);
  const [params] = vi.mocked(apiClient.listParts).mock.calls[0];
  expect(params.has("attrs")).toBe(false);
  expect(params.has("page")).toBe(false);
});

it("blocks selection of retained rows during category changes, including on mobile", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { ...base, id: 1, name: "IC", slug: "ic" }, { ...base, id: 2, name: "抵抗", slug: "r" },
  ]);
  const data = (id: number) => ({ items: [part(id)], total: 1, page: 1, pageSize: 50 });
  let finish!: (value: ReturnType<typeof data>) => void;
  const pending = new Promise<ReturnType<typeof data>>(resolve => { finish = resolve; });
  vi.mocked(apiClient.listParts).mockImplementation(async params => params.get("categoryId") === "2" ? pending : data(1));
  mount("/parts?categoryId=1");
  await screen.findByRole("row", { name: /Part-1/ });
  fireEvent.click(screen.getByRole("button", { name: "抵抗" }));
  await waitFor(() => expect(apiClient.listParts).toHaveBeenCalledTimes(2));
  const boxes = [...within(screen.getByRole("table")).getAllByRole("checkbox"),
    within(screen.getByRole("article")).getByRole("checkbox")];
  for (const box of boxes) {
    expect((box as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(box);
  }
  finish(data(2));
  const current = await screen.findByRole("row", { name: /Part-2/ });
  expect(screen.queryByRole("button", { name: "一括削除" })).toBeNull();
  fireEvent.click(within(current).getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "一括削除" }));
  expect(apiClient.bulkArchiveParts).toHaveBeenCalledWith([2]);
});
