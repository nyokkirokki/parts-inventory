// @vitest-environment jsdom
import { AccessContext } from "../../src/web/lib/access";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { PartDetail } from "../../src/shared/types";
import { PartDetailPage } from "../../src/web/routes/PartDetailPage";
import { apiClient } from "../../src/web/lib/api-client";

vi.mock("../../src/web/lib/api-client", () => ({ movementPageSize: 30, apiClient: { peekList: vi.fn(), olderMovements: vi.fn(), getPart: vi.fn(), deletePart: vi.fn() } }));
vi.mock("../../src/web/components/parts/StockAdjuster", () => ({ StockAdjuster: () => null }));
vi.mock("../../src/web/components/parts/PartProjectsPanel", () => ({ PartProjectsPanel: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function part(id: number): PartDetail {
  return { id, categoryId: 1, categoryName: "IC", categorySlug: "ic", modelNumber: "Part-" + id,
    name: "Part-" + id, stockQuantity: 1, lowStockThreshold: 0, searchText: "", createdAt: "2026-01-01",
    updatedAt: "2026-01-01", attributes: [], tags: [], alternatives: [], movements: [] } as PartDetail;
}
it("never exposes the previous part's delete action after navigation fails", async () => {
  vi.mocked(apiClient.getPart).mockImplementation(async (id) => {
    if (id === 1) return part(1);
    throw new Error("部品が見つかりません");
  });
  render(<AccessContext.Provider value="admin"><MemoryRouter initialEntries={["/parts/1"]}><Link to="/parts/2">次の部品</Link><Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes></MemoryRouter></AccessContext.Provider>);
  await screen.findByRole("heading", {name:"Part-1"});
  fireEvent.click(screen.getByRole("link", {name:"次の部品"}));
  expect(screen.queryByRole("button", {name:"削除"})).toBeNull();
  await screen.findByText("部品が見つかりません");
  expect(screen.queryByRole("heading", {name:"Part-1"})).toBeNull();
  expect(apiClient.deletePart).not.toHaveBeenCalled();
});
it("ignores a late response from the previous route", async () => {
  let finish: (value: PartDetail) => void = () => {};
  vi.mocked(apiClient.getPart).mockImplementation((id) => id === 1 ? new Promise<PartDetail>((resolve) => { finish = resolve; }) : Promise.resolve(part(2)));
  render(<AccessContext.Provider value="admin"><MemoryRouter initialEntries={["/parts/1"]}><Link to="/parts/2">次の部品</Link><Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes></MemoryRouter></AccessContext.Provider>);
  await waitFor(() => expect(apiClient.getPart).toHaveBeenCalledWith(1));
  fireEvent.click(screen.getByRole("link", {name:"次の部品"}));
  await screen.findByRole("heading", {name:"Part-2"});
  finish(part(1));
  await waitFor(() => expect(screen.queryByRole("heading", {name:"Part-1"})).toBeNull());
});

it("shows the parent / child category path while keeping the child link", async () => {
  vi.mocked(apiClient.getPart).mockResolvedValue({ ...part(1), categoryId: 2, categoryName: "DCDCコンバータ", categoryParentName: "IC" });
  render(<AccessContext.Provider value="admin"><MemoryRouter initialEntries={["/parts/1"]}><Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes></MemoryRouter></AccessContext.Provider>);
  const link = await screen.findByRole("link", { name: "IC / DCDCコンバータ" });
  expect(link.getAttribute("href")).toBe("/parts?categoryId=2");
});

it("previews a matching model instantly, waits for detail before enabling actions and restores filters", async () => {
  let finish!: (result: PartDetail) => void;
  vi.mocked(apiClient.peekList).mockReturnValueOnce({ items: [part(4)], total: 1, page: 1, pageSize: 50, overview: undefined });
  vi.mocked(apiClient.getPart).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<AccessContext.Provider value="admin">
    <MemoryRouter initialEntries={[{ pathname: "/parts/4", state: { partsSearch: "q=Part&page=2" } }]}>
      <Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes>
    </MemoryRouter>
  </AccessContext.Provider>);
  expect(screen.getByRole("heading", { name: "Part-4" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "削除" })).toBeNull();
  finish({ ...part(4), modelNumber: "Updated" });
  await screen.findByRole("heading", { name: "Updated" });
  expect(screen.getByRole("link", { name: "一覧へ戻る" }).getAttribute("href")).toBe("/parts?q=Part&page=2");
  expect(screen.getByRole("button", { name: "削除" })).toBeTruthy();
});

it.each([31, 45, 60, 61])("shows all %i movements and stops at the last page", async total => {
  const history = Array.from({ length: total }, (_, i) => ({
    id: total - i, partId: 1, movementType: "in" as const, quantityBefore: 0,
    quantityAfter: 1, quantityDelta: 1, createdAt: "2026-01-01", memo: "row-" + (total - i),
  }));
  vi.mocked(apiClient.getPart).mockResolvedValue({ ...part(1), movements: history.slice(0, 31) });
  vi.mocked(apiClient.olderMovements).mockImplementation(async (_, before) =>
    history.filter(row => row.id < before).slice(0, 31));
  render(<MemoryRouter initialEntries={["/parts/1"]}><Routes>
    <Route path="/parts/:id" element={<PartDetailPage />} />
  </Routes></MemoryRouter>);
  await screen.findByText("row-" + total);
  for (let loaded = 30; loaded < total; loaded += 30) {
    fireEvent.click(screen.getByRole("button", { name: "さらに表示" }));
    await waitFor(() => expect(screen.getAllByText(/^row-/)).toHaveLength(Math.min(total, loaded + 30)));
  }
  expect(screen.queryByRole("button", { name: "さらに表示" })).toBeNull();
  expect(screen.getAllByText(/^row-/).map(cell => cell.textContent)).toEqual(history.map(row => row.memo));
});
