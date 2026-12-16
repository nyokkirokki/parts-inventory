// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CategorySidebar } from "../../src/web/components/parts/CategorySidebar";

afterEach(cleanup);
const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
const categories = [
  { ...base, id: 1, name: "IC", slug: "ic", parentId: null },
  { ...base, id: 2, name: "DCDCコンバータ", slug: "dcdc", parentId: 1 },
  { ...base, id: 3, name: "抵抗", slug: "resistor", parentId: null },
];

it("expands and collapses a parent without changing the filter", () => {
  const onSelect = vi.fn();
  render(<CategorySidebar categories={categories} selectedId={null} onSelect={onSelect} />);
  const toggle = screen.getByRole("button", { name: "ICの子カテゴリを開く" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: "DCDCコンバータ" })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "DCDCコンバータ" }));
  expect(onSelect).toHaveBeenCalledWith("2");
  fireEvent.click(screen.getByRole("button", { name: "ICの子カテゴリを閉じる" }));
  expect(screen.queryByRole("button", { name: "DCDCコンバータ" })).toBeNull();
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it("selects parent, standalone and all categories and opens the selected child's parent", () => {
  const onSelect = vi.fn();
  render(<CategorySidebar categories={categories} selectedId="2" onSelect={onSelect} />);
  expect(screen.getByRole("button", { name: "DCDCコンバータ" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "IC", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "抵抗" }));
  fireEvent.click(screen.getByRole("button", { name: "全カテゴリ" }));
  expect(onSelect.mock.calls).toEqual([["1"], ["3"], [""]]);
});

it("provides a compact mobile disclosure", () => {
  render(<CategorySidebar categories={categories} selectedId={null} onSelect={vi.fn()} />);
  const mobile = screen.getByRole("button", { name: "カテゴリ一覧" });
  expect(mobile.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(mobile);
  expect(mobile.getAttribute("aria-expanded")).toBe("true");
  expect(within(screen.getByRole("navigation", { name: "カテゴリ一覧" })).getByText("IC")).toBeTruthy();
});
