// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { FindPage } from "../../src/web/routes/FindPage";
import { apiClient } from "../../src/web/lib/api-client";

vi.mock("../../src/web/lib/api-client", () => ({ apiClient: { listCategories: vi.fn(), listCategoryAttributes: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the all-parts card beside child categories, linked to the parent filter", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { ...base, id: 1, name: "IC", slug: "ic", parentId: null, partCount: 5 },
    { ...base, id: 2, name: "DCDCコンバータ", slug: "dcdc", parentId: 1, partCount: 4 },
  ]);
  render(<MemoryRouter initialEntries={["/find?parentId=1"]}><FindPage /></MemoryRouter>);
  expect((await screen.findByRole("link", { name: /すべて/ })).getAttribute("href")).toBe("/parts?categoryId=1");
  expect(screen.getByRole("link", { name: /DCDCコンバータ/ }).getAttribute("href")).toBe("/parts?categoryId=2");
  expect(apiClient.listCategoryAttributes).not.toHaveBeenCalled();
});
