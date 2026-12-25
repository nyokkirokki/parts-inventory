// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {PartForm} from "../../src/web/components/parts/PartForm";
import {apiClient} from "../../src/web/lib/api-client";
import type {AttributeDefinition,PartDetail} from "../../src/shared/types";
vi.mock("../../src/web/lib/api-client",()=>({apiClient:{listCategoryAttributes:vi.fn(),listAttributeValues:vi.fn()}}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const base={sortOrder:0,createdAt:"",updatedAt:""};
const categories=[{...base,id:1,name:"IC",slug:"ic"},{...base,id:2,name:"抵抗",slug:"r"}];
const def:AttributeDefinition={...base,id:1,categoryId:1,key:"package",label:"パッケージ",dataType:"text",isSearchable:true};
const part:PartDetail={id:1,categoryId:1,categoryName:"IC",categorySlug:"ic",modelNumber:"A",name:"A",stockQuantity:1,lowStockThreshold:0,searchText:"",createdAt:"",updatedAt:"",attributes:[],attributeValues:[{id:1,partId:1,attributeDefinitionId:1,key:"package",label:"パッケージ",valueText:"0603"}],tags:[],movements:[],alternatives:[]};
it("preserves typed-only and edited values when changing category and returning",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockImplementation(async id=>id===1?[def]:[]);
  const submit=vi.fn(async()=>{});
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={part} onSubmit={submit}/></MemoryRouter>);
  const input=await screen.findByPlaceholderText("値を入力");
  expect((input as HTMLInputElement).value).toBe("0603");
  fireEvent.change(input,{target:{value:"0805"}});
  const category=screen.getByDisplayValue("IC");
  fireEvent.change(category,{target:{value:"2"}});
  await waitFor(()=>expect(screen.queryByPlaceholderText("値を入力")).toBeNull());
  fireEvent.change(category,{target:{value:"1"}});
  await waitFor(()=>expect((screen.getByPlaceholderText("値を入力") as HTMLInputElement).value).toBe("0805"));
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  await waitFor(()=>expect(submit).toHaveBeenCalledWith(expect.objectContaining({categoryId:1,attributes:[expect.objectContaining({key:"package",value:"0805"})]})));
});
it("blocks saving when specification definitions cannot be loaded",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockRejectedValue(new Error("offline"));
  const submit=vi.fn(async()=>{});
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={part} onSubmit={submit}/></MemoryRouter>);
  await screen.findByRole("alert");
  const save=screen.getByRole("button",{name:"保存"}) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.submit(save.closest("form")!);
  expect(submit).not.toHaveBeenCalled();
});

it("allows typed prefixes in number definitions and keeps legacy values visible on edit",async()=>{
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([{...def,key:"capacitance",label:"静電容量",dataType:"number",unit:"F"}]);
  const submit=vi.fn(async()=>{});
  const initialPart={...part,attributeValues:[],attributes:[{key:"capacitance",value:"47u",unit:"F"}]};
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={initialPart} onSubmit={submit}/></MemoryRouter>);
  const input=await screen.findByPlaceholderText("値を入力") as HTMLInputElement;
  expect(input.value).toBe("47u");
  fireEvent.change(input,{target:{value:"22uu"}});
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:"22u"}});
  expect(input.value).toBe("22u");
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  await waitFor(()=>expect(submit).toHaveBeenCalledWith(expect.objectContaining({attributes:[expect.objectContaining({key:"capacitance",value:"22u",unit:"F"})]})));
});

it("blocks conflicting prefixes on text specifications and allows corrections", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([{...def,key:"resistance",label:"抵抗値",dataType:"text",unit:"nΩ"}]);
  const submit=vi.fn(async()=>{});
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={{...part,attributeValues:[]}} onSubmit={submit}/></MemoryRouter>);
  const input=await screen.findByPlaceholderText("値を入力");
  fireEvent.change(input,{target:{value:"22u"}});
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("抵抗値");
  fireEvent.change(input,{target:{value:"22"}});
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  await waitFor(()=>expect(submit).toHaveBeenCalledTimes(1));
});
