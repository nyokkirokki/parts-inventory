import { describe, expect, it, vi } from "vitest";
import { createTestClient } from "./harness";

describe("D1 category and aggregate read optimization", () => {
  it("preserves direct + child counts, zero stock overlap, archived exclusion and empty categories", async () => {
    const client = createTestClient();
    const category = async (name: string, parentId?: number) => {
      const res = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name, parentId }) });
      expect(res.response.status).toBe(201);
      return res.body.data;
    };
    const parent = await category("Read-opt parent");
    const child = await category("Read-opt child", parent.id);
    const empty = await category("Read-opt empty", parent.id);
    const other = await category("Read-opt other");
    const part = async (categoryId: number, modelNumber: string, stockQuantity: number, lowStockThreshold: number) => {
      const res = await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId, modelNumber, name: modelNumber, stockQuantity, lowStockThreshold, price: 2 }) });
      expect(res.response.status).toBe(201);
      return res.body.data.id;
    };
    await part(parent.id, "READ-DIRECT", 0, 2);
    await part(child.id, "READ-CHILD", 1, 2);
    await part(child.id, "READ-HEALTHY", 5, 2);
    const archived = await part(child.id, "READ-ARCHIVED", 0, 2);
    await part(other.id, "READ-OTHER", 9, 2);
    expect((await client.request(`/api/parts/${archived}`, { method: "DELETE" })).response.status).toBe(200);
    const categories = (await client.request("/api/categories")).body.data;
    const byId = (id: number) => categories.find((c: { id: number }) => c.id === id);
    expect(byId(parent.id)).toMatchObject({ partCount: 3, outOfStockCount: 1, lowStockCount: 2 });
    expect(byId(child.id)).toMatchObject({ partCount: 2, outOfStockCount: 0, lowStockCount: 1 });
    expect(byId(empty.id)).toMatchObject({ partCount: 0, outOfStockCount: 0, lowStockCount: 0 });
    expect(byId(other.id)).toMatchObject({ partCount: 1, outOfStockCount: 0, lowStockCount: 0 });
    for (const [suffix, expected] of [["", 3], ["&archived=all", 4], ["&archived=archived", 1], ["&stockStatus=low_stock", 2], ["&q=Read-opt%20parent", 3]] as const) {
      const query = `categoryId=${parent.id}${suffix}`;
      const list = await client.request(`/api/parts?${query}&pageSize=1`);
      const stats = await client.request(`/api/parts/stats?${query}`);
      const analytics = await client.request(`/api/parts/analytics?${query}`);
      expect(list.response.status).toBe(200);
      expect(list.body.total).toBe(expected);
      expect(stats.body.data.count).toBe(expected);
      expect(analytics.body.data.totals.count).toBe(expected);
      expect(analytics.body.data.totals).toEqual(stats.body.data);
    }
    const analytics = (await client.request(`/api/parts/analytics?categoryId=${parent.id}`)).body.data;
    expect(analytics.stockHealth).toEqual({ out: 1, low: 1, healthy: 1 });
  });
});

it("returns the same page, totals and five newest results in one overview request", async () => {
  const { request } = createTestClient();
  for (let i = 0; i < 8; i++) {
    const result = await request("/api/parts", { method: "POST", body: JSON.stringify({
      categoryId: 2, modelNumber: "OV-" + i, name: "OV-" + i, stockQuantity: i, price: i % 2 ? null : 42,
      attributes: [{ key: "package", value: "ov-case" + i }],
    }) });
    expect(result.response.status).toBe(201);
  }
  for (const filter of ["categoryId=2", "q=OV-", "q=ov-case", "q=no-such-ov", "q=OV-&categoryId=2&sort=attr_package", "q=OV-&stockStatus=in_stock"]) {
    const stats = (await request("/api/parts/stats?" + filter)).body.data;
    if (filter === "q=OV-") {
      expect(stats).toEqual({ count: 8, valuedCount: 4, totalStock: 28, totalValue: 504 });
    }
    const recentFilter = new URLSearchParams(filter);
    recentFilter.set("sort", "updatedAt");
    const recent = (await request("/api/parts?" + recentFilter + "&direction=desc&pageSize=5")).body.data;
    for (const page of [1, 2, 100]) {
      const path = "/api/parts?" + filter + "&pageSize=3&page=" + page;
      const original = (await request(path)).body;
      const { response, body } = await request(path + "&overview=1");
      expect(response.status).toBe(200);
      expect(body.data).toEqual(original.data);
      expect(body.total).toBe(original.total);
      expect(body.overview.stats).toEqual(stats);
      expect(body.overview.recent).toEqual(recent.map(({ id, modelNumber, updatedAt }: { id: number; modelNumber: string; updatedAt: string }) =>
        ({ id, modelNumber, updatedAt })));
    }
  }
});

it("resolves alternative links in display order with one query regardless of candidate count", async () => {
  const { db, request } = createTestClient();
  async function add(modelNumber: string, alternatives: string[] = []) {
    const res = await request("/api/parts", { method: "POST", body: JSON.stringify({
      categoryId: 2, modelNumber, name: modelNumber + " name", stockQuantity: 1, alternatives,
    }) });
    expect(res.response.status).toBe(201);
    return res.body.data.id;
  }
  const linked = await add("ALT-active");
  const archived = await add("ALT-old");
  await request("/api/parts/" + archived, { method: "DELETE" });
  const id = await add("ALT-self", ["ALT-active name", "ALT-old", "ALT-self", "unknown", "ALT-active"]);
  const prepare = vi.spyOn(db, "prepare");
  await request("/api/parts/" + linked);
  const emptyDetailQueries = prepare.mock.calls.length;
  prepare.mockClear();
  const detail = await request("/api/parts/" + id);
  expect(prepare).toHaveBeenCalledTimes(emptyDetailQueries);
  expect(detail.body.data.alternatives).toEqual([
    { text: "ALT-active name", linkedPartId: linked },
    { text: "ALT-old", linkedPartId: null },
    { text: "ALT-self", linkedPartId: null },
    { text: "unknown", linkedPartId: null },
    { text: "ALT-active", linkedPartId: linked },
  ]);
  expect(prepare.mock.calls.filter(([sql]) => /FROM part_alternatives/i.test(sql))).toHaveLength(1);
  prepare.mockRestore();
});

it("exports every matching row in list order, without the list page limit", async () => {
  const { request } = createTestClient();
  for (const modelNumber of ["PARITY-C", "PARITY-A", "PARITY-B", "OUTSIDE"]) {
    const created = await request("/api/parts", { method: "POST", body: JSON.stringify({
      categoryId: 2, modelNumber, name: modelNumber, stockQuantity: 1,
      attributes: [{ key: "package", value: "0603" }],
    }) });
    expect(created.response.status).toBe(201);
  }
  const query = "categoryId=2&q=PARITY-";
  const first = await request("/api/parts?" + query + "&pageSize=2");
  const last = await request("/api/parts?" + query + "&pageSize=2&page=2");
  const exported = await request("/api/export/parts?" + query + "&format=json&mode=raw");
  expect(first.body.data).toHaveLength(2);
  expect(last.body.data).toHaveLength(1);
  expect(exported.body.parts).toEqual([...first.body.data, ...last.body.data]);
});

it("finds a full model number even when legacy search text omits the suffix", async () => {
  const { request } = createTestClient();
  const query = "q=ATMEGA328P-PU";
  const list = await request("/api/parts?" + query + "&overview=1");
  expect(list.body.data).toContainEqual(expect.objectContaining({ modelNumber: "ATMEGA328P-PU" }));
  expect(list.body.overview.stats.count).toBe(1);
  expect((await request("/api/parts/stats?" + query)).body.data.count).toBe(1);
});

it("keeps the latest five independent of page order and offset on a broad keyword match", async () => {
  const { request, db } = createTestClient();
  const ids: number[] = [];
  for (let i = 0; i < 12; i++) {
    const created = await request("/api/parts", { method: "POST", body: JSON.stringify({
      categoryId: 2, modelNumber: "PAGE-" + i, name: "PAGE", stockQuantity: i,
    }) });
    ids.push(created.body.data.id);
  }
  await db.prepare("UPDATE parts SET updated_at = '2026-01-01' WHERE model_number LIKE 'PAGE-%'").run();
  for (const page of [1, 2, 3, 4]) {
    const { body } = await request("/api/parts?q=PAGE-&sort=stockQuantity&direction=asc&pageSize=5&overview=1&page=" + page);
    expect(body.data.map((item: { id: number }) => item.id)).toEqual(ids.slice((page - 1) * 5, page * 5));
    expect(body.overview.recent.map((item: { id: number }) => item.id)).toEqual(ids.slice(-5).reverse());
    expect(body.overview.stats).toMatchObject({ count: 12, totalStock: 66 });
  }
});

it("resolves exact model numbers before same-name alternatives, then falls back after archive", async () => {
  const { request } = createTestClient();
  async function add(modelNumber: string, name: string, alternatives: string[] = []) {
    const result = await request("/api/parts", { method: "POST", body: JSON.stringify({
      categoryId: 2, modelNumber, name, alternatives, stockQuantity: 1,
    }) });
    return result.body.data.id;
  }
  const named = await add("ALT-NAME", "ALT-KEY");
  const model = await add("ALT-KEY", "Other");
  const source = await add("ALT-SOURCE", "Source", ["ALT-KEY"]);
  const link = async () => (await request("/api/parts/" + source)).body.data.alternatives[0].linkedPartId;
  expect(await link()).toBe(model);
  await request("/api/parts/" + model, { method: "DELETE" });
  expect(await link()).toBe(named);
});

it("omits only search text when requesting a compact overview", async () => {
  const { request } = createTestClient();
  const path = "/api/parts?overview=1&q=ATMEGA328P-PU";
  const full = (await request(path)).body;
  expect(full.data[0].searchText).toBeDefined();
  for (const item of full.data) delete item.searchText;
  expect((await request(path + "&compact=1")).body).toEqual(full);
});
