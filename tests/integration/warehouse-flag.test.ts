import { describe, expect, it, vi } from "vitest";
import { createTestClient } from "./harness";
import { isWarehouseLabPath } from "../../src/worker/features/experiments/warehouse-flag";

const paths = [
  "/labs/warehouse-3d",
  "/labs/warehouse-3d/",
  "/labs/warehouse-3d/index.html",
  "/labs/warehouse-3d/game.js",
  "/labs/warehouse-3d/lab.js",
  "/labs/warehouse-3d/lab.css",
  "/labs/warehouse-3d/model.js",
  "/labs/warehouse-3d/index",
  "/labs//warehouse-3d/index.html",
  "/labs/%77arehouse-3d/game.js",
  "/labs%2Fwarehouse-3d/game.js",
  "/labs/warehouse-3d%2Fgame.js",
  "/labs/warehouse-3d/%2e/game.js",
];
function mockAssets() {
  const fetch = vi.fn(async (_request: Request) => new Response("asset", { status: 200 }));
  return { fetch, binding: { fetch } as unknown as Fetcher };
}

describe("warehouse experiment server-side kill switch", () => {
  it.each(paths)("recognizes experiment asset paths: %s", path => {
    expect(isWarehouseLabPath(path)).toBe(true);
  });
  it.each(["/parts", "/api/parts", "/labs/other", "/labs/warehouse-3d-other", "/assets/main.js"])("does not classify unrelated paths: %s", path => {
    expect(isWarehouseLabPath(path)).toBe(false);
  });
  it.each([undefined, "", "false", "TRUE", "1"])("defaults closed for flag %s", async flag => {
    const assets = mockAssets();
    const client = createTestClient({ ASSETS: assets.binding, WAREHOUSE_3D_ENABLED: flag });
    for (const path of paths) {
      const response = await client.raw(path, { headers: { accept: "text/html" } });
      expect(response.status, path).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect((await client.raw("/labs/warehouse-3d/game.js", { method: "HEAD" })).status).toBe(404);
    expect(assets.fetch).not.toHaveBeenCalled();
  });
  it("allows authenticated experiment assets only when explicitly enabled", async () => {
    const assets = mockAssets();
    const client = createTestClient({ ASSETS: assets.binding, WAREHOUSE_3D_ENABLED: "true" });
    expect((await client.raw("/labs/warehouse-3d/index.html")).status).toBe(200);
    expect((await client.raw("/labs/warehouse-3d/game.js")).status).toBe(200);
    expect((await client.raw("/labs/warehouse-3d/index.html", { headers: { authorization: "" } })).status).toBe(401);
    expect(assets.fetch).toHaveBeenCalledTimes(2);
  });
  it("does not fall back to the normal SPA for a missing lab asset", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("missing", { status: 404 }));
    const client = createTestClient({ ASSETS: { fetch } as unknown as Fetcher, WAREHOUSE_3D_ENABLED: "true" });
    expect((await client.raw("/labs/warehouse-3d/missing", { headers: { accept: "text/html" } })).status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, "true"])("keeps normal assets, SPA fallback and inventory API available (%s)", async flag => {
    const fetch = vi.fn(async (request: Request) => new Response("asset", { status: new URL(request.url).pathname === "/parts" ? 404 : 200 }));
    const client = createTestClient({ ASSETS: { fetch } as unknown as Fetcher, WAREHOUSE_3D_ENABLED: flag });
    expect((await client.raw("/parts", { headers: { accept: "text/html" } })).status).toBe(200);
    expect((await client.raw("/assets/main.js")).status).toBe(200);
    expect((await client.raw("/api/health")).status).toBe(200);
    expect((await client.raw("/api/parts")).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("warehouse navigation status", () => {
  it.each([undefined, "", "false", "TRUE", "1", "true"])("reports only the exact enabled state for %s", async flag => {
    const client = createTestClient({ WAREHOUSE_3D_ENABLED: flag });
    const result = await client.request("/api/experiments/warehouse-3d");
    expect(result.response.status).toBe(200);
    expect(result.body).toEqual({ enabled: flag === "true" });
    expect(result.response.headers.get("cache-control")).toBe("no-store");
    expect(result.response.headers.get("content-security-policy")).toBeTruthy();
  });
  it.each([undefined, "true"])("does not disclose status without authentication (%s)", async flag => {
    const client = createTestClient({ WAREHOUSE_3D_ENABLED: flag });
    expect((await client.raw("/api/experiments/warehouse-3d", { headers: { authorization: "" } })).status).toBe(401);
  });
  it("cannot enable assets through query strings or client headers", async () => {
    const assets = mockAssets();
    const client = createTestClient({ ASSETS: assets.binding });
    expect((await client.request("/api/experiments/warehouse-3d?enabled=true")).body).toEqual({ enabled: false });
    expect((await client.raw("/labs/warehouse-3d/index.html?enabled=true", { headers: { "x-warehouse-3d-enabled": "true" } })).status).toBe(404);
    expect(assets.fetch).not.toHaveBeenCalled();
  });
});
