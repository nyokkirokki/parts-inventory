// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PartCreatePage } from "../../src/web/routes/PartCreatePage";
import {Link, MemoryRouter, Route, Routes} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {PartForm} from "../../src/web/components/parts/PartForm";
import {apiClient} from "../../src/web/lib/api-client";
import type {AttributeDefinition,PartDetail} from "../../src/shared/types";
vi.mock("../../src/web/lib/api-client",()=>({apiClient: {
  listCategoryAttributes: vi.fn(),
  listAttributeValues: vi.fn(),
  listCategories: async () => hierarchy,
  listTags: async () => [],
  listStatuses: async () => [],
  getPart: async (id: number) => ({ ...part, id, categoryId: id === 8 ? 3 : 2, modelNumber: "A" + id }),
}}));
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

function getCategorySelect(label: string) {
  const field = screen.getByLabelText(label);
  if (!(field instanceof HTMLSelectElement)) throw new Error(label);
  return field;
}

const hierarchy = [
  {...base, id:3, parentId:1, name:"Arduino", slug:"arduino"},
  ...categories,
  {...base, id:4, parentId:2, name:"チップ抵抗", slug:"chip"},
  {...base, id:5, name:"その他", slug:"other"},
];

it("filters children and saves the selected child on creation", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  const submit = vi.fn(async () => {});
  render(<MemoryRouter><PartForm categories={hierarchy} tags={[]} statuses={[]} onSubmit={submit}/></MemoryRouter>);
  const parent = getCategorySelect("親カテゴリ");
  const child = getCategorySelect("子カテゴリ");
  expect(Array.from(parent.options, o => o.text)).toEqual(["IC", "抵抗", "その他"]);
  expect(Array.from(child.options, o => o.text)).toEqual(["親カテゴリに直接登録", "Arduino"]);
  fireEvent.change(parent, {target:{value:"2"}});
  expect(Array.from(child.options, o => o.text)).toEqual(["親カテゴリに直接登録", "チップ抵抗"]);
  fireEvent.change(child, {target:{value:"4"}});
  fireEvent.change(screen.getByLabelText("型番"), {target:{value:"R1"}});
  const save = screen.getByRole("button", {name:"保存"}) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(apiClient.listCategoryAttributes).toHaveBeenLastCalledWith(4);
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({categoryId:4})));
});

it("restores an existing child and clears it when switching parents", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  const submit = vi.fn(async () => {});
  render(<MemoryRouter><PartForm categories={hierarchy} tags={[]} statuses={[]} initialPart={{...part, categoryId:3}} onSubmit={submit}/></MemoryRouter>);
  const parent = getCategorySelect("親カテゴリ");
  const child = getCategorySelect("子カテゴリ");
  expect(parent.value).toBe("1");
  expect(child.value).toBe("3");
  fireEvent.change(parent, {target:{value:"2"}});
  expect(child.value).toBe("2");
  fireEvent.change(parent, {target:{value:"5"}});
  expect(child.disabled).toBe(true);
  const save = screen.getByRole("button", {name:"保存"}) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({categoryId:5})));
});

function renderDuplicate() {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  render(
    <MemoryRouter initialEntries={["/parts/new?duplicate=8"]}>
      <Link to="/parts/new">新規作成</Link>
      <Link to="/parts/new?duplicate=9">別の部品を複製</Link>
      <Routes>
        <Route path="/parts/new" element={<PartCreatePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

it("clears the copied part and child category when opening a fresh form", async () => {
  renderDuplicate();
  await screen.findByDisplayValue("A8-COPY");
  expect(screen.getByLabelText("子カテゴリ")).toHaveValue("3");
  fireEvent.click(screen.getByText("新規作成"));
  await waitFor(() => expect(screen.getByLabelText("型番")).toHaveValue(""));
  expect(screen.getByLabelText("親カテゴリ")).toHaveValue("1");
  expect(screen.getByLabelText("子カテゴリ")).toHaveValue("1");
});

it("loads the new source when switching directly between duplicates", async () => {
  renderDuplicate();
  await screen.findByDisplayValue("A8-COPY");
  fireEvent.click(screen.getByText("別の部品を複製"));
  await screen.findByDisplayValue("A9-COPY");
  expect(screen.getByLabelText("親カテゴリ")).toHaveValue("2");
});

it("shows the free attribute label in edit mode without replacing its storage key", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  const submit = vi.fn(async () => {});
  const attr = {key:"item-c4ij73",label:"実装形態",value:"SMD"};
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={{...part,attributeValues:[],attributes:[attr]}} onSubmit={submit}/></MemoryRouter>);
  const save = screen.getByRole("button",{name:"保存"});
  await waitFor(() => expect(save).toBeEnabled());
  expect(screen.queryByDisplayValue(attr.key)).toBeNull();
  fireEvent.change(screen.getByDisplayValue(attr.label), {target:{value:"実装方式"}});
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    attributes:[expect.objectContaining({...attr,label:"実装方式"})],
  })));
});

it("still submits newly typed free attribute names as keys", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  const submit = vi.fn(async () => {});
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} onSubmit={submit}/></MemoryRouter>);
  const save = screen.getByRole("button",{name:"保存"});
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.change(screen.getByLabelText("型番"),{target:{value:"A1"}});
  fireEvent.change(screen.getByPlaceholderText(/^項目名/),{target:{value:"実装形態"}});
  fireEvent.change(screen.getByPlaceholderText(/^値（例/),{target:{value:"SMD"}});
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    attributes:[expect.objectContaining({key:"実装形態",value:"SMD"})],
  })));
});

it("shows a rejected save and keeps the draft available for retry", async () => {
  vi.mocked(apiClient.listCategoryAttributes).mockResolvedValue([]);
  const submit = vi.fn().mockRejectedValueOnce(new Error("画像は全体で2,000枚までです。")).mockResolvedValueOnce(undefined);
  render(<MemoryRouter><PartForm categories={categories} tags={[]} statuses={[]} initialPart={part} onSubmit={submit} /></MemoryRouter>);
  const save = screen.getByRole("button", { name: "保存" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.change(screen.getByLabelText("型番"), { target: { value: "KEEP-ME" } });
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("2,000枚");
  expect(screen.getByLabelText("型番")).toHaveValue("KEEP-ME");
  fireEvent.click(save);
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("alert")).toBeNull();
});
