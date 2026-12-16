import { describe, expect, it, vi } from "vitest";
import { createTestClient } from "./harness";
import { isRetiredAssetPath } from "../../src/worker/middleware/retired-paths";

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

describe("retired warehouse paths", () => {
  it.each(paths)("recognizes retired assets: %s", path => {
    expect(isRetiredAssetPath(path)).toBe(true);
  });
  it.each(["/parts", "/api/parts", "/labs/other", "/labs/warehouse-3d-other", "/assets/main.js"])("does not classify unrelated paths: %s", path => {
    expect(isRetiredAssetPath(path)).toBe(false);
  });
  it("rejects all retired assets even with stale asset bindings and an old enabled flag", async () => {
    const assets = mockAssets();
    const stale = { ASSETS: assets.binding, WAREHOUSE_3D_ENABLED: "true" };
    const client = createTestClient(stale);
    for (const path of paths) {
      const response = await client.raw(path, { headers: { accept: "text/html" } });
      expect(response.status, path).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect((await client.raw("/labs/warehouse-3d/game.js", { method: "HEAD" })).status).toBe(404);
    expect((await client.raw("/api/experiments/warehouse-3d")).status).toBe(404);
    expect((await client.raw("/labs/warehouse-3d/index.html", { headers: { authorization: "" } })).status).toBe(401);
    expect((await client.raw("/api/experiments/warehouse-3d", { headers: { authorization: "" } })).status).toBe(401);
    expect(assets.fetch).not.toHaveBeenCalled();
  });
  it("preserves normal assets, SPA fallback and inventory APIs", async () => {
    const fetch = vi.fn(async (request: Request) => new Response("asset", { status: new URL(request.url).pathname === "/parts" ? 404 : 200 }));
    const client = createTestClient({ ASSETS: { fetch } as unknown as Fetcher });
    expect((await client.raw("/parts", { headers: { accept: "text/html" } })).status).toBe(200);
    expect((await client.raw("/assets/main.js")).status).toBe(200);
    expect((await client.raw("/api/health")).status).toBe(200);
    expect((await client.raw("/api/parts")).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
