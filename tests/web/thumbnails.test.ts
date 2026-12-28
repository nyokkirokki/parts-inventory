import { afterEach, expect, it, vi } from "vitest";
import { cropArea, loadThumbnail } from "../../src/web/lib/thumbnails";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("batches uncached images, coalesces duplicate renders and reuses cached versions", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(async (path: string) => {
    const keys = new URL(path, "https://inventory.test").searchParams.getAll("v");
    expect(keys.length).toBeLessThanOrEqual(24);
    return { ok: true, json: async () => ({ data: Object.fromEntries(keys.map(key => [key, "image-" + key])) }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  const keys = Array.from({ length: 50 }, () => crypto.randomUUID());
  const requests = keys.map(loadThumbnail);
  expect(loadThumbnail(keys[0])).toBe(requests[0]);
  await vi.advanceTimersByTimeAsync(50);
  expect(await Promise.all(requests)).toEqual(keys.map(key => "image-" + key));
  await Promise.all(keys.map(loadThumbnail));
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("allows retry after a failed batch", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { retry: "ok" } }) }));
  const first = loadThumbnail("retry");
  await vi.advanceTimersByTimeAsync(50);
  expect(await first).toBeUndefined();
  const second = loadThumbnail("retry");
  await vi.advanceTimersByTimeAsync(50);
  expect(await second).toBe("ok");
});

it("preserves the entire frame or crops at the chosen zoom and position", () => {
  const source = { width: 1200, height: 800 } as ImageBitmap;
  expect(cropArea(source, 0, 1, 1)).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  expect(cropArea(source, 1, 0.5, 0.5)).toEqual({ x: 200, y: 0, width: 800, height: 800 });
  expect(cropArea(source, 2, 1, 1)).toEqual({ x: 800, y: 400, width: 400, height: 400 });
});

it("keeps a full page of three photos per part and evicts the least recently used photo", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(async (path: string) => {
    const keys = new URL(path, "https://inventory.test").searchParams.getAll("v");
    return { ok: true, json: async () => ({ data: Object.fromEntries(keys.map(key => [key, key])) }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  const keys = Array.from({ length: 150 }, () => crypto.randomUUID());
  const load = async (versions: string[]) => {
    const pending = versions.map(loadThumbnail);
    await vi.advanceTimersByTimeAsync(50);
    expect(await Promise.all(pending)).toEqual(versions);
  };
  await load(keys);
  fetchMock.mockClear();
  await load(keys);
  await load([keys[0]]);
  expect(fetchMock).not.toHaveBeenCalled();
  await load([crypto.randomUUID()]);
  await load([keys[0], keys[1]]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toContain("v=" + keys[1]);
  expect(fetchMock.mock.calls[1][0]).not.toContain(keys[0]);
});

it("limits concurrent image batches to three even during another scroll", async () => {
  vi.useFakeTimers();
  const finish: (() => void)[] = [];
  const fetchMock = vi.fn(() => new Promise(resolve => finish.push(() => resolve({ ok: false }))));
  vi.stubGlobal("fetch", fetchMock);
  const pending = Array.from({ length: 72 }, () => loadThumbnail(crypto.randomUUID()));
  await vi.advanceTimersByTimeAsync(50);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  pending.push(loadThumbnail(crypto.randomUUID()));
  await vi.advanceTimersByTimeAsync(50);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  finish.shift()!();
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  finish.forEach(done => done());
  await Promise.all(pending);
});
