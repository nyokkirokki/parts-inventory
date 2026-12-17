import { describe, expect, it } from "vitest";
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
