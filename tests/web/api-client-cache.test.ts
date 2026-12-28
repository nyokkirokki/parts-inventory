import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, invalidateAllCache } from "../../src/web/lib/api-client";

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function jsonResponse(data: unknown): Response {
  return { ok: true, json: async () => ({ data }) } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invalidateAllCache();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("api-client cache", () => {
  it("serves a fresh GET from cache without refetching", async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ id: 1 }]));

    await apiClient.listCategories();
    await apiClient.listCategories();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent identical GETs into a single request", async () => {
    const d = deferred<Response>();
    fetchMock.mockReturnValue(d.promise);

    const p1 = apiClient.listCategories();
    const p2 = apiClient.listCategories();
    d.resolve(jsonResponse([{ id: 1 }]));
    await Promise.all([p1, p2]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("normalizes query order so equivalent filters share a cache entry", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [], total: 0, page: 1, pageSize: 50 }) } as unknown as Response);

    await apiClient.listParts(new URLSearchParams("q=uart&categoryId=3"));
    await apiClient.listParts(new URLSearchParams("categoryId=3&q=uart"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("invalidates parts cache when a related resource mutates", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [], total: 0, page: 1, pageSize: 50 }) } as unknown as Response);
    await apiClient.listParts(new URLSearchParams());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Mutating a category should drop the parts list cache (names are embedded).
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 1, name: "x" }));
    await apiClient.createCategory({ name: "x" });

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [], total: 0, page: 1, pageSize: 50 }) } as unknown as Response);
    await apiClient.listParts(new URLSearchParams());
    // 1 (initial list) + 1 (createCategory) + 1 (refetched list) = 3
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("returns stale data immediately and revalidates in the background", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(jsonResponse([{ id: 1 }]));

    await apiClient.listCategories(); // fresh, fetch #1
    // categories TTL is 5min; advance past it but stay within the stale grace window.
    vi.advanceTimersByTime(6 * 60_000);

    await apiClient.listCategories(); // stale → returns immediately + triggers background refetch
    await vi.advanceTimersByTimeAsync(0); // let the background refetch settle

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("upstream JSON-only mutation compatibility", () => {
  it.each([
    ["restore part", () => apiClient.restorePart(123), "/api/parts/123/restore"],
    ["undo import", () => apiClient.revertImportBatch(456), "/api/import/batches/456/revert"],
  ])("%s sends application/json even with empty data", async (_name, invoke, url) => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, deleted: 0, restored: 0, failed: 0 }));
    await invoke();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(url);
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });
});


describe("hierarchy category count cache", () => {
  it("invalidates category counts after archiving a part", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    await apiClient.listCategories();
    await apiClient.deletePart(1);
    await apiClient.listCategories();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("bodyless DELETE compatibility", () => {
  const cases: Array<[string, () => Promise<unknown>]> = [
    ["/api/parts/123", () => apiClient.deletePart(123)],
    ["/api/parts/123/permanent", () => apiClient.permanentlyDeletePart(123)],
    ["/api/categories/123", () => apiClient.deleteCategory(123)],
    ["/api/locations/123", () => apiClient.deleteLocation(123)],
    ["/api/tags/123", () => apiClient.deleteTag(123)],
    ["/api/projects/123", () => apiClient.deleteProject(123)],
    ["/api/statuses/123", () => apiClient.deleteStatus(123)],
  ];
  it.each(cases)("%s declares JSON even without a payload", async (url, invoke) => {
    fetchMock.mockResolvedValue(jsonResponse({ok:true}));
    await invoke();
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(url);
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
  });
});


describe("aggregate request cache", () => {
  it.each(["getPartsStats", "getPartsAnalytics"] as const)("%s reuses cache across pages and sorting, but not filters", async (method) => {
    fetchMock.mockResolvedValue(jsonResponse({ count: 2 }));
    const first = new URLSearchParams("categoryId=3&page=1&pageSize=50&sort=name&direction=asc");
    await apiClient[method](first);
    await apiClient[method](new URLSearchParams("categoryId=3&page=2&pageSize=100&sort=price&direction=desc"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.get("page")).toBe("1");
    await apiClient[method](new URLSearchParams("categoryId=4"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

it("refreshes definitions and headers on reopen while sharing simultaneous reads", async () => {
  fetchMock.mockImplementation(async () => jsonResponse([]));
  for (const read of [apiClient.listCategoryAttributes, apiClient.listCategoryHeaders]) {
    await Promise.all([read(123), read(123)]);
    await read(123);
  }
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it("bounds GET cache growth and retains frequently opened details", async () => {
  fetchMock.mockResolvedValue(jsonResponse({ id: 1 }));
  for (let id = 1; id <= 96; id++) await apiClient.getPart(id);
  await apiClient.getPart(1);
  await apiClient.getPart(97);
  await apiClient.getPart(1);
  expect(fetchMock).toHaveBeenCalledTimes(97);
  await apiClient.getPart(2);
  expect(fetchMock).toHaveBeenCalledTimes(98);
});

it("does not let a late GET replace the newer pending request after a stock update", async () => {
  const old = deferred<Response>();
  const fresh = deferred<Response>();
  fetchMock.mockReturnValueOnce(old.promise).mockResolvedValueOnce(jsonResponse({ stockQuantity: 2 }))
    .mockReturnValueOnce(fresh.promise);
  const first = apiClient.getPart(42);
  await apiClient.changeStock(42, { type: "in", quantity: 1 });
  const second = apiClient.getPart(42);
  old.resolve(jsonResponse({ stockQuantity: 1 }));
  await first;
  const third = apiClient.getPart(42);
  fresh.resolve(jsonResponse({ stockQuantity: 2 }));
  expect(await second).toEqual({ stockQuantity: 2 });
  expect(await third).toEqual({ stockQuantity: 2 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("releases failed reads for retry and keeps structured errors for both reads and writes", async () => {
  const error = { code: "CONFLICT", message: "changed", details: { revision: 3 } };
  const failure = () => new Response(JSON.stringify({ error }), { status: 409 });
  fetchMock.mockResolvedValueOnce(failure()).mockResolvedValueOnce(failure()).mockResolvedValueOnce(jsonResponse({ id: 7 }));
  const expected = { ...error, status: 409 };
  await expect(apiClient.getPart(7)).rejects.toMatchObject(expected);
  await expect(apiClient.restorePart(7)).rejects.toMatchObject(expected);
  expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST", body: "{}" });
  await expect(apiClient.getPart(7)).resolves.toEqual({ id: 7 });
});

it("keeps unrelated details on a receipt while invalidating list previews and the changed part", async () => {
  const query = new URLSearchParams("overview=1&pageSize=50");
  fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 2 }])).mockResolvedValue(jsonResponse({ id: 2 }));
  await apiClient.listParts(query);
  expect(apiClient.peekList(query)?.items).toEqual([{ id: 2 }]);
  await apiClient.getPart(2);
  await apiClient.getPart(21);
  await apiClient.changeStock(2, { type: "in", quantity: 1 });
  expect(apiClient.peekList(query)).toBeUndefined();
  fetchMock.mockClear();
  await apiClient.getPart(21);
  expect(fetchMock).not.toHaveBeenCalled();
  await apiClient.getPart(2);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("does not show expired previews or use stale detail as a fresh stock check", async () => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValueOnce(jsonResponse([])).mockResolvedValueOnce(jsonResponse({ id: 1, stockQuantity: 4 }))
    .mockResolvedValueOnce(jsonResponse({ id: 1, stockQuantity: 6 }));
  const query = new URLSearchParams("overview=1");
  await apiClient.listParts(query);
  await apiClient.getPart(1);
  vi.advanceTimersByTime(31000);
  expect(apiClient.peekList(query)).toBeUndefined();
  expect((await apiClient.getPart(1)).stockQuantity).toBe(6);
});

it("returns refreshed quantities on the first list visit after expiry", async () => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 1, stockQuantity: 5 }]))
    .mockResolvedValueOnce(jsonResponse([{ id: 1, stockQuantity: 9 }]));
  const query = new URLSearchParams("overview=1&pageSize=50");
  await apiClient.listParts(query);
  vi.advanceTimersByTime(31_000);
  expect((await apiClient.listParts(query)).items[0].stockQuantity).toBe(9);
});
