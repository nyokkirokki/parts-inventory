// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { CategorySettingsPage } from "../../src/web/routes/CategorySettingsPage";
import { apiClient } from "../../src/web/lib/api-client";
vi.mock("../../src/web/lib/api-client",()=>({apiClient:{listCategories:vi.fn(),listCategoryAttributes:vi.fn(),listCategoryHeaders:vi.fn(),updateCategoryAttributes:vi.fn(),updateCategoryHeaders:vi.fn(),updateCategoryConfiguration:vi.fn()}}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
function mount(){
  vi.mocked(apiClient.listCategories).mockResolvedValue([{id:1,name:"抵抗",slug:"r",sortOrder:0,createdAt:"",updatedAt:""}]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([]);
  render(<MemoryRouter initialEntries={["/categories/1/settings"]}><Routes><Route path="/categories/:id/settings" element={<CategorySettingsPage/>}/></Routes></MemoryRouter>);
}
it("offers a dropdown for standard specifications and fills a new local definition",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  mount();
  fireEvent.click(await screen.findByRole("button",{name:/仕様項目を追加/}));
  fireEvent.change(screen.getByLabelText("仕様項目を選択"),{target:{value:"package"}});
  expect(screen.getByDisplayValue("パッケージ")).toBeTruthy();
  expect(apiClient.updateCategoryAttributes).not.toHaveBeenCalled();
});
it("reuses a hidden existing specification instead of duplicating it",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([{id:8,categoryId:1,key:"old-package",label:"パッケージ",dataType:"text",isSearchable:true,sortOrder:0,createdAt:"",updatedAt:""}]);
  mount();
  await screen.findByDisplayValue("パッケージ");
  fireEvent.click(screen.getByRole("button",{name:/仕様項目を追加/}));
  fireEvent.change(screen.getByLabelText("仕様項目を選択"),{target:{value:"existing:8"}});
  await waitFor(()=>expect(screen.queryByLabelText("仕様項目を選択")).toBeNull());
  expect(screen.getAllByDisplayValue("パッケージ")).toHaveLength(1);
  expect((screen.getByRole("checkbox",{name:"一覧に表示"}) as HTMLInputElement).checked).toBe(true);
});

it("hides an existing spec without deleting its definition or changing its key",async()=>{
  const definition={id:8,categoryId:1,key:"old-package",label:"パッケージ",dataType:"text" as const,isSearchable:true,sortOrder:0,createdAt:"",updatedAt:""};
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([definition]);
  mount();
  vi.mocked(apiClient.updateCategoryConfiguration).mockResolvedValue({ok:true});
  await screen.findByDisplayValue("パッケージ");
  fireEvent.click(screen.getByRole("button",{name:"一覧から外す"}));
  fireEvent.click(screen.getByRole("button",{name:"変更を保存"}));
  await waitFor(()=>expect(apiClient.updateCategoryConfiguration).toHaveBeenCalledWith(1,expect.objectContaining({
    attributes:[expect.objectContaining({id:8,key:"old-package"})],
    headers:[expect.objectContaining({attributeIndex:0,isVisible:false})],
  })));
  expect(apiClient.updateCategoryAttributes).not.toHaveBeenCalled();
  expect(apiClient.updateCategoryHeaders).not.toHaveBeenCalled();
});

it("offers withstand voltage and material and reuses the existing rated voltage definition",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([{id:9,categoryId:1,key:"voltage",label:"定格電圧",dataType:"text",isSearchable:true,sortOrder:0,createdAt:"",updatedAt:""}]);
  mount();
  await screen.findByDisplayValue("定格電圧");
  fireEvent.click(screen.getByRole("button",{name:/仕様項目を追加/}));
  expect(screen.getByRole("option",{name:"耐圧"})).toBeTruthy();
  expect(screen.getByRole("option",{name:"材質"})).toBeTruthy();
  fireEvent.change(screen.getByLabelText("仕様項目を選択"),{target:{value:"rated_voltage"}});
  expect(screen.getAllByDisplayValue("定格電圧")).toHaveLength(1);
  expect(screen.queryByLabelText("仕様項目を選択")).toBeNull();
});

it("saves the chosen order and keeps specification IDs tied to the correct headers", async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue(["静電容量","耐圧"].map((label,index)=>({
    id:index+1,categoryId:1,key:["capacitance","rated_voltage"][index],label,
    dataType:"number" as const,isSearchable:true,sortOrder:index,createdAt:"",updatedAt:""
  })));
  mount();
  fireEvent.click(await screen.findByRole("button",{name:"耐圧を上へ"}));
  fireEvent.click(screen.getByRole("button",{name:"変更を保存"}));
  await waitFor(()=>expect(apiClient.updateCategoryConfiguration).toHaveBeenCalledWith(1,{
    attributes:[expect.objectContaining({id:2,key:"rated_voltage"}),expect.objectContaining({id:1,key:"capacitance"})],
    headers:[expect.objectContaining({label:"耐圧",attributeIndex:0,sortOrder:0}),expect.objectContaining({label:"静電容量",attributeIndex:1,sortOrder:10})]
  }));
});
