import { describe, expect, it } from "vitest";
import { createTestClient } from "./harness";

describe("category hierarchy and part deletion", () => {
  it("creates a child, includes its parts in parent results and protects the parent", async () => {
    const client = createTestClient();
    const parent = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Hierarchy parent" }) });
    expect(parent.response.status).toBe(201);
    const parentId = parent.body.data.id;
    const child = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Hierarchy child", parentId }) });
    expect(child.response.status).toBe(201);
    const childId = child.body.data.id;
    expect(child.body.data.parentId).toBe(parentId);
    const invalid = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Third level", parentId: childId }) });
    expect(invalid.response.status).toBe(400);
    const cycle = await client.request(`/api/categories/${parentId}`, { method: "PUT", body: JSON.stringify({ name: "Hierarchy parent", parentId: childId }) });
    expect(cycle.response.status).toBe(400);
    const blocked = await client.request(`/api/categories/${parentId}`, { method: "DELETE" });
    expect(blocked.response.status).toBe(409);
    const part = await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: childId, modelNumber: "HIER-1", name: "Test part", stockQuantity: 3 }) });
    expect(part.response.status).toBe(201);
    const id = part.body.data.id;
    expect(part.body.data).toMatchObject({ categoryId: childId, categoryName: "Hierarchy child", categoryParentName: "Hierarchy parent" });
    const detail = await client.request(`/api/parts/${id}`);
    expect(detail.body.data).toMatchObject({ categoryId: childId, categoryName: "Hierarchy child", categoryParentName: "Hierarchy parent" });
    const list = await client.request(`/api/parts?categoryId=${parentId}`);
    expect(list.body.data.find((item: { id: number }) => item.id === id)).toMatchObject({ categoryName: "Hierarchy child", categoryParentName: "Hierarchy parent" });
    expect(list.body.data.map((item: { id: number }) => item.id)).toContain(id);
    const categories = await client.request("/api/categories");
    expect(categories.body.data.find((item: { id: number }) => item.id === parentId).partCount).toBe(1);
    const archived = await client.request(`/api/parts/${id}`, { method: "DELETE" });
    expect(archived.response.status).toBe(200);
    const active = await client.request(`/api/parts?categoryId=${parentId}`);
    expect(active.body.data).toHaveLength(0);
    const archivedList = await client.request(`/api/parts?categoryId=${parentId}&archived=archived`);
    expect(archivedList.body.data).toHaveLength(1);
    const permanent = await client.request(`/api/parts/${id}/permanent`, { method: "DELETE" });
    expect(permanent.response.status).toBe(200);
    const gone = await client.request(`/api/parts/${id}`);
    expect(gone.response.status).toBe(404);
  });
});

describe("hierarchy and deletion safety", () => {
  it("enforces parent constraints even for direct concurrent writes and supports same names under different parents", async () => {
    const client = createTestClient();
    const create = async (name: string, parentId?: number) => client.request("/api/categories", { method: "POST", body: JSON.stringify({ name, parentId }) });
    const a = (await create("Root A")).body.data.id;
    const b = (await create("Root B")).body.data.id;
    const c = (await create("Root C")).body.data.id;
    const missing = await create("Missing parent", 999999);
    expect(missing.response.status).toBe(400);
    const self = await client.request(`/api/categories/${a}`, { method: "PUT", body: JSON.stringify({ name: "Root A", parentId: a }) });
    expect(self.response.status).toBe(400);
    const childA = await create("Shared", a);
    const childB = await create("Shared", b);
    expect(childA.response.status).toBe(201);
    expect(childB.response.status).toBe(201);
    expect(childA.body.data.slug).not.toBe(childB.body.data.slug);
    expect((await create("Shared", a)).response.status).toBe(409);
    const parentMove = await client.request(`/api/categories/${a}`, { method: "PUT", body: JSON.stringify({ name: "Root A", parentId: c }) });
    expect(parentMove.response.status).toBe(409);
    await expect(client.db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").bind(c, a).run()).rejects.toThrow("CATEGORY_HAS_CHILDREN");
    await expect(client.db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").bind(childB.body.data.id, c).run()).rejects.toThrow("INVALID_CATEGORY_PARENT");
    const d = (await create("Root D")).body.data.id;
    const race = await Promise.allSettled([
      client.db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").bind(d, c).run(),
      client.db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").bind(c, d).run(),
    ]);
    expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const conflict = await client.request(`/api/categories/${childA.body.data.id}`, { method: "PUT", body: JSON.stringify({ name: "Shared", parentId: b }) });
    expect(conflict.response.status).toBe(409);
    const moved = await client.request(`/api/categories/${childA.body.data.id}`, { method: "PUT", body: JSON.stringify({ name: "Moved child", parentId: b }) });
    expect(moved.response.status).toBe(200);
    expect(moved.body.data.parentId).toBe(b);
  });

  it("preserves project links through archive/restore and rejects permanent deletion while referenced", async () => {
    const client = createTestClient();
    const cat = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Safe deletes" }) });
    const part = await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: cat.body.data.id, modelNumber: "SAFE-1", name: "Safe", stockQuantity: 3, price: 10 }) });
    const id = part.body.data.id;
    expect((await client.request(`/api/parts/${id}/permanent`, { method: "DELETE" })).body.error.code).toBe("PART_NOT_ARCHIVED");
    const project = await client.request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Safety project", parts: [{ partId: id, quantityRequired: 2 }] }) });
    expect(project.response.status).toBe(201);
    expect((await client.request(`/api/parts/${id}`, { method: "DELETE" })).response.status).toBe(200);
    expect((await client.request(`/api/parts/${id}/restore`, { method: "POST" })).response.status).toBe(200);
    expect((await client.request(`/api/parts/${id}`, { method: "DELETE" })).response.status).toBe(200);
    const blocked = await client.request(`/api/parts/${id}/permanent`, { method: "DELETE" });
    expect(blocked.response.status).toBe(409);
    expect(blocked.body.error.code).toBe("PART_IN_PROJECT");
    const detail = await client.request(`/api/projects/${project.body.data.id}`);
    expect(detail.body.data.parts[0].partId).toBe(id);
    expect(detail.body.data.totals.partsCost).toBe(20);
    expect((await client.request(`/api/parts/${id}`)).body.data.archivedAt).toBeTruthy();
  });

  it("rolls back cascade deletions if an unknown restrictive FK blocks the part", async () => {
    const client = createTestClient();
    const cat = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "FK safety" }) });
    const part = await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: cat.body.data.id, modelNumber: "FK-1", name: "FK", stockQuantity: 3, alternatives: ["Alt"] }) });
    const id = part.body.data.id;
    await client.db.exec("CREATE TABLE extra_reference (part_id INTEGER REFERENCES parts(id) ON DELETE RESTRICT)");
    await client.db.prepare("INSERT INTO extra_reference VALUES (?)").bind(id).run();
    await client.request(`/api/parts/${id}`, { method: "DELETE" });
    const rejected = await client.request(`/api/parts/${id}/permanent`, { method: "DELETE" });
    expect(rejected.response.status).toBe(409);
    expect(rejected.body.error.code).toBe("PART_IN_USE");
    expect((await client.db.prepare("SELECT COUNT(*) AS n FROM part_alternatives WHERE part_id = ?").bind(id).first<{ n: number }>())?.n).toBe(1);
    expect((await client.db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE part_id = ?").bind(id).first<{ n: number }>())?.n).toBeGreaterThan(0);
    expect((await client.request(`/api/parts/${id}`)).response.status).toBe(200);
  });
});

it("rejects ambiguous import category names and accepts an explicit slug", async () => {
  const client = createTestClient();
  const a = await client.request("/api/categories", {method:"POST", body:JSON.stringify({name:"First",slug:"collision"})});
  const b = await client.request("/api/categories", {method:"POST", body:JSON.stringify({name:"collision",slug:"second"})});
  expect(a.response.status).toBe(201);
  expect(b.response.status).toBe(201);
  const insert = (category: string) => client.request("/api/import/parts", {method:"POST",body:JSON.stringify({rows:[{category,model_number:"IMPORT-COLLISION",name:"Test"}]})});
  const ambiguous = await insert("collision");
  expect(ambiguous.body.data.failed).toBe(1);
  expect(ambiguous.body.data.created).toBe(0);
  expect((await insert("slug:missing")).body.data.failed).toBe(1);
  expect((await insert("slug:second")).body.data.created).toBe(1);
  expect((await client.request("/api/parts?categoryId=" + a.body.data.id)).body.data).toHaveLength(0);
  expect((await client.request("/api/parts?categoryId=" + b.body.data.id)).body.data).toHaveLength(1);
});

it("returns null for root categories and reflects parent renames in child part paths", async () => {
  const client = createTestClient();
  const parent = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "ZZ parent" }) })).body.data;
  const child = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "AA child", parentId: parent.id }) })).body.data;
  const root = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "MM root" }) })).body.data;
  const rootPart = (await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: root.id, modelNumber: "PATH-ROOT", name: "Root", stockQuantity: 1 }) })).body.data;
  const childPart = (await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: child.id, modelNumber: "PATH-CHILD", name: "Child", stockQuantity: 1 }) })).body.data;
  expect(rootPart.categoryParentName).toBeNull();
  const sorted = await client.request("/api/parts?sort=categoryName&direction=asc");
  const matching = sorted.body.data.filter((row: { id: number }) => [rootPart.id, childPart.id].includes(row.id));
  expect(matching.map((row: { id: number }) => row.id)).toEqual([rootPart.id, childPart.id]);
  expect((await client.request(`/api/categories/${parent.id}`, { method: "PUT", body: JSON.stringify({ name: "Renamed parent" }) })).response.status).toBe(200);
  expect((await client.request(`/api/parts/${childPart.id}`)).body.data).toMatchObject({ categoryParentName: "Renamed parent", categoryName: "AA child" });
});

it("matches the live category path in list, totals, analytics and keyword-filtered export", async () => {
  const client = createTestClient();
  const parent = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Unique Path Parent" }) })).body.data;
  const child = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Path Child", parentId: parent.id }) })).body.data;
  const other = (await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Unrelated Root" }) })).body.data;
  const makePart = async (categoryId: number, modelNumber: string) => (await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId, modelNumber, name: modelNumber, stockQuantity: 1 }) })).body.data;
  const direct = await makePart(parent.id, "PATH-DIRECT");
  const nested = await makePart(child.id, "PATH-NESTED");
  await makePart(other.id, "PATH-OTHER");
  const ids = [direct.id, nested.id].sort((a, b) => a - b);
  const q = encodeURIComponent("Unique Path Parent");
  const list = await client.request(`/api/parts?q=${q}`);
  expect(list.response.status).toBe(200);
  expect(list.body.total).toBe(2);
  expect(list.body.data.map((row: { id: number }) => row.id).sort((a: number, b: number) => a - b)).toEqual(ids);
  expect((await client.request(`/api/parts/stats?q=${q}`)).body.data.count).toBe(2);
  expect((await client.request(`/api/parts/analytics?q=${q}`)).body.data.totals.count).toBe(2);
  const exported = await client.request(`/api/export/parts?format=json&mode=raw&q=${q}`);
  expect(exported.response.status).toBe(200);
  expect(exported.body.parts.map((row: { id: number }) => row.id).sort((a: number, b: number) => a - b)).toEqual(ids);
  const fullPath = encodeURIComponent("Unique Path Parent / Path Child");
  const full = await client.request(`/api/parts?q=${fullPath}`);
  expect(full.body.data.map((row: { id: number }) => row.id)).toEqual([nested.id]);
  expect((await client.request(`/api/categories/${parent.id}`, { method: "PUT", body: JSON.stringify({ name: "Renamed Unique Parent" }) })).response.status).toBe(200);
  const renamed = await client.request(`/api/parts?q=${encodeURIComponent("Renamed Unique Parent / Path Child")}`);
  expect(renamed.body.data.map((row: { id: number }) => row.id)).toEqual([nested.id]);
  expect((await client.request(`/api/parts?q=${fullPath}`)).body.total).toBe(0);
});
