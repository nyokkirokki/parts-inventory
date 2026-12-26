// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { CategorySettingsPage } from "../../src/web/routes/CategorySettingsPage";
import { apiClient } from "../../src/web/lib/api-client";
vi.mock("../../src/web/lib/api-client",()=>({apiClient:{listFreeAttributes:vi.fn(),listCategories:vi.fn(),listCategoryAttributes:vi.fn(),listCategoryHeaders:vi.fn(),updateCategoryAttributes:vi.fn(),updateCategoryHeaders:vi.fn(),updateCategoryConfiguration:vi.fn()}}));
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.resetAllMocks();});
function mount(free: Awaited<ReturnType<typeof apiClient.listFreeAttributes>> = [], headers: Awaited<ReturnType<typeof apiClient.listCategoryHeaders>> = []){
  vi.mocked(apiClient.listFreeAttributes).mockResolvedValue(free);
  vi.mocked(apiClient.listCategories).mockResolvedValue([{id:1,name:"抵抗",slug:"r",sortOrder:0,createdAt:"",updatedAt:""}]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue(headers);
  render(<MemoryRouter initialEntries={["/categories/1/settings"]}><Routes><Route path="/categories/:id/settings" element={<CategorySettingsPage/>}/></Routes></MemoryRouter>);
}
it("only offers category-local free attributes, keeping the original key on save",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  mount([{key:"item-c4ij73",label:"実装形態",unit:null}]);
  fireEvent.click(await screen.findByRole("button",{name:/仕様項目を追加/}));
  expect(apiClient.listFreeAttributes).toHaveBeenCalledWith(1);
  expect(screen.queryByRole("option",{name:"抵抗値"})).toBeNull();
  fireEvent.change(screen.getByLabelText("仕様項目を選択"),{target:{value:"free:item-c4ij73"}});
  expect((screen.getByPlaceholderText("例: 抵抗値") as HTMLInputElement).value).toBe("実装形態");
  fireEvent.click(screen.getByRole("button",{name:"変更を保存"}));
  await waitFor(()=>expect(apiClient.updateCategoryConfiguration).toHaveBeenCalledWith(1,expect.objectContaining({
    attributes:[expect.objectContaining({key:"item-c4ij73",label:"実装形態"})],
  })));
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
  mount([], [{id:11,categoryId:1,attributeDefinitionId:8,attributeDefinition:definition,label:definition.label,isVisible:true,sortOrder:0}]);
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

it("only deletes an existing definition after confirmation and save",async()=>{
  const definition = {id:9,categoryId:1,key:"max_input_voltage",label:"最大入力電圧",dataType:"number" as const,unit:"V",isSearchable:true,sortOrder:20,createdAt:"",updatedAt:""};
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValueOnce([definition]).mockResolvedValue([]);
  const confirm = vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  mount([], [{id:12,categoryId:1,attributeDefinitionId:9,attributeDefinition:definition,label:definition.label,isVisible:true,sortOrder:20}]);
  const remove = await screen.findByRole("button",{name:"仕様項目を削除"});
  expect(screen.getByRole("button",{name:"一覧から外す"})).toBeTruthy();
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([]);
  fireEvent.click(remove);
  expect(screen.getByDisplayValue("最大入力電圧")).toBeTruthy();
  fireEvent.click(remove);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByDisplayValue("最大入力電圧")).toBeNull();
  expect(apiClient.updateCategoryConfiguration).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"変更を保存"}));
  await waitFor(()=>expect(apiClient.updateCategoryConfiguration).toHaveBeenCalledWith(1,{
    deleteAttributeIds:[9],attributes:[],headers:[],
  }));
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
