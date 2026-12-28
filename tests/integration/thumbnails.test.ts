import { expect, it } from "vitest";
import { authHeader, createTestClient } from "./harness";

// One-pixel JPEG, generated locally.
const thumbnail = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAHCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ADoDFU3/2Q==";
const part = { categoryId: 2, modelNumber: "PIC", name: "PIC", stockQuantity: 1 };

it("keeps photos private and out of list responses, supports replace, clear and cascading delete", async () => {
  const { request, raw, db } = createTestClient({
    BASIC_AUTH_VIEWER_USER: "read", BASIC_AUTH_VIEWER_PASSWORD: "read-only",
  });
  const created = await request("/api/parts", { method: "POST", body: JSON.stringify({ ...part, thumbnail }) });
  expect(created.response.status).toBe(201);
  const { id, thumbnailVersion: version } = created.body.data;
  const url = "/api/parts/" + id;
  const photos = "/api/parts/thumbnails?v=";
  const viewer = { authorization: authHeader("read", "read-only") };
  const edit = async (value?: string | null) => request(url, {
    method: "PUT", body: JSON.stringify({ ...part, editRevision: (await request(url)).body.data.editRevision, thumbnail: value }),
  });
  const list = await request("/api/parts?q=PIC");
  expect(list.body.data).toContainEqual(expect.objectContaining({ id, thumbnailVersion: version }));
  expect(JSON.stringify(list.body)).not.toContain(thumbnail);
  expect((await raw(photos + version, { headers: { authorization: authHeader("x","x") } })).status).toBe(401);
  expect((await raw(url, { method: "PUT", headers: viewer, body: JSON.stringify({ ...part, thumbnail }) })).status).toBe(403);
  const read = await request(photos + version, { headers: viewer });
  expect(read.response.headers.get("Cache-Control")).toBe("no-store");
  expect(read.body.data).toEqual({ [version]: thumbnail });
  expect((await edit()).body.data.thumbnailVersion).toBe(version);
  const replaced = (await edit(thumbnail)).body.data.thumbnailVersion;
  expect(replaced).not.toBe(version);
  expect((await request(photos + version + "&v=" + replaced)).body.data).toEqual({ [replaced]: thumbnail });
  expect((await edit(null)).body.data.thumbnailVersion).toBeUndefined();
  expect((await request(photos + replaced)).body.data).toEqual({});
  const final = (await edit(thumbnail)).body.data.thumbnailVersion;
  await raw(url, { method: "DELETE" });
  expect((await request(photos + final)).body.data[final]).toBe(thumbnail);
  expect((await raw(url + "/permanent", { method: "DELETE" })).status).toBe(200);
  expect((await request(photos + final)).body.data).toEqual({});
  expect(await db.prepare("SELECT used FROM thumbnail_usage").first()).toEqual({ used: 0 });
});

it("rejects malformed, oversized, over-dimensioned photos and excessive batch sizes", async () => {
  const { raw } = createTestClient();
  const wide = Buffer.from(thumbnail, "base64");
  wide.writeUInt16BE(161, wide.indexOf(Buffer.from([255, 192])) + 7);
  for (const value of ["!!!", "A".repeat(16388), btoa("<svg/>"), thumbnail.slice(0, -4), wide.toString("base64")]) {
    expect((await raw("/api/parts", { method: "POST", body: JSON.stringify({ ...part, thumbnail: value }) })).status).toBe(400);
  }
  expect((await raw("/api/parts/thumbnails?v=" + Array(25).fill(crypto.randomUUID()).join("&v="))).status).toBe(400);
});

it("rolls back a creation at the cap while permitting replacements", async () => {
  const { db, request } = createTestClient();
  await db.exec(`
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<2000)
    INSERT INTO parts(category_id, model_number, name) SELECT 2, 'cap-'||i, 'cap' FROM n;
    INSERT INTO part_thumbnails(part_id, version, jpeg) SELECT id, 'fixture-'||id, 'AAAA' FROM parts WHERE name='cap';
  `);
  const body = JSON.stringify({ ...part, thumbnail });
  expect((await request("/api/parts", { method: "POST", body })).response.status).toBe(409);
  expect(await db.prepare("SELECT id FROM parts WHERE model_number='PIC'").first()).toBeNull();
  const row = await db.prepare("SELECT id FROM parts WHERE name='cap' LIMIT 1").first<{id:number}>();
  const url = "/api/parts/" + row!.id;
  const replaced = await request(url, { method: "PUT", body: JSON.stringify({ ...part, thumbnail, editRevision: (await request(url)).body.data.editRevision }) });
  expect(replaced.response.status).toBe(200);
  const full = await request(url, {
    method: "PUT", body: JSON.stringify({ ...part, editRevision: replaced.body.data.editRevision, photos: { 1: thumbnail, 2: thumbnail } }),
  });
  expect(full.response.status).toBe(409);
  expect(full.body.error.code).toBe("THUMBNAIL_LIMIT");
  expect(await db.prepare("SELECT used FROM thumbnail_usage").first()).toEqual({ used: 2000 });
  expect((await request(url)).body.data.photoVersions).toEqual(replaced.body.data.photoVersions);
});

it("does not undo an imported creation after a photo is added", async () => {
  const { request } = createTestClient();
  const imported = await request("/api/import/parts", { method: "POST", body: JSON.stringify({
    mode: "update", rows: [{ category: "受動部品", model_number: "PIC", name: "PIC", stock_quantity: 1 }],
  }) });
  const { id } = (await request("/api/parts?q=PIC")).body.data.find((p: typeof part) => p.modelNumber === "PIC");
  const url = "/api/parts/" + id;
  const edited = await request(url, { method: "PUT", body: JSON.stringify({ ...part, thumbnail, editRevision: (await request(url)).body.data.editRevision }) });
  expect(edited.response.status).toBe(200);
  const undo = await request("/api/import/batches/" + imported.body.data.batchId + "/revert", { method: "POST", body: "{}" });
  expect(undo.response.status).toBe(409);
});

it("stores up to three independent photos and promotes the first remaining slot", async () => {
  const { request } = createTestClient();
  const create = (photos: Record<number, string>) => request("/api/parts", {
    method: "POST", body: JSON.stringify({ ...part, photos }),
  });
  const photos = { 1: thumbnail, 2: thumbnail, 3: thumbnail };
  expect((await create({ ...photos, 4: thumbnail })).response.status).toBe(400);
  expect((await create({ ...photos, 3: "bad" })).response.status).toBe(400);
  const created = await create(photos);
  expect(created.response.status).toBe(201);
  const { id, photoVersions: keys } = created.body.data;
  expect(new Set(Object.values(keys)).size).toBe(3);
  expect(created.body.data.thumbnailVersion).toBe(keys[1]);
  const list = (await request("/api/parts?q=PIC")).body.data;
  expect(JSON.stringify(list)).not.toContain(keys[2]);
  const url = "/api/parts/" + id;
  const update = async (changes: Record<number, string | null>) => {
    const result = await request(url, { method: "PUT", body: JSON.stringify({ ...part, editRevision: (await request(url)).body.data.editRevision, photos: changes }) });
    expect(result.response.status).toBe(200);
    return result.body.data;
  };
  const next = await update({ 1: null, 3: thumbnail });
  expect(next.thumbnailVersion).toBe(keys[2]);
  expect(next.photoVersions[3]).not.toBe(keys[3]);
  const old = await request("/api/parts/thumbnails?v=" + Object.values(keys).join("&v="));
  expect(old.body.data).toEqual({ [keys[2]]: thumbnail });
  expect((await update({ 2: null, 3: null })).thumbnailVersion).toBeUndefined();
});

it("rejects a stale photo edit after stock changes, without changing the photo, stock or movement history", async () => {
  const { request } = createTestClient();
  const created = await request("/api/parts", { method: "POST", body: JSON.stringify({ ...part, thumbnail }) });
  const snapshot = created.body.data;
  const path = "/api/parts/" + snapshot.id;
  const stock = await request(path + "/stock", { method: "POST", body: JSON.stringify({ type: "in", quantity: 5 }) });
  expect(stock.response.status).toBe(200);
  const before = (await request(path)).body.data;
  const stale = await request(path, { method: "PUT", body: JSON.stringify({
    ...part, photos: { 1: null }, editRevision: snapshot.editRevision,
  }) });
  expect(stale.response.status).toBe(409);
  expect(stale.body.error.code).toBe("PART_EDIT_CONFLICT");
  expect((await request(path)).body.data).toEqual(before);
});

it("prevents an older editor from deleting a replacement even within the same second", async () => {
  const { request } = createTestClient();
  const created = await request("/api/parts", { method: "POST", body: JSON.stringify({ ...part, thumbnail }) });
  const { id, editRevision } = created.body.data;
  const url = "/api/parts/" + id;
  const edit = (photo: string | null) => request(url, {
    method: "PUT", body: JSON.stringify({ ...part, photos: { 1: photo }, editRevision }),
  });
  const first = await edit(thumbnail);
  expect(first.response.status).toBe(200);
  expect((await edit(null)).response.status).toBe(409);
  expect((await request(url)).body.data.thumbnailVersion).toBe(first.body.data.thumbnailVersion);
});

it("rolls back the whole edit if another writer wins between validation and the D1 batch", async () => {
  const { request, db } = createTestClient();
  const created = await request("/api/parts", {
    method: "POST", body: JSON.stringify({ ...part, photos: { 1: thumbnail, 2: thumbnail } }),
  });
  const { id, editRevision, photoVersions, movements } = created.body.data;
  const url = "/api/parts/" + id;
  const batch = db.batch.bind(db);
  db.batch = async statements => {
    await db.prepare("UPDATE parts SET memo = ? WHERE id = ?").bind("other editor", id).run();
    return batch(statements);
  };
  const result = await request(url, { method: "PUT", body: JSON.stringify({
    ...part, stockQuantity: 99, photos: { 1: null, 3: thumbnail }, editRevision,
  }) });
  expect(result.response.status).toBe(409);
  expect(result.body.error.code).toBe("PART_EDIT_CONFLICT");
  expect((await request(url)).body.data).toMatchObject({
    memo: "other editor", stockQuantity: part.stockQuantity, photoVersions, movements,
  });
  expect(await db.prepare("SELECT used FROM thumbnail_usage").first()).toEqual({ used: 2 });
});

it("keeps all photo versions through an import update and undo", async () => {
  const { request } = createTestClient();
  const created = await request("/api/parts", { method: "POST", body: JSON.stringify({
    ...part, photos: { 1: thumbnail, 2: thumbnail, 3: thumbnail },
  }) });
  const { id, photoVersions } = created.body.data;
  const url = "/api/parts/" + id;
  const imported = await request("/api/import/parts", { method: "POST", body: JSON.stringify({
    mode: "update", rows: [{ category: "受動部品", model_number: "PIC", name: "Imported", stock_quantity: 9 }],
  }) });
  expect(imported.body.data.updated).toBe(1);
  expect((await request(url)).body.data).toMatchObject({ stockQuantity: 9, photoVersions });
  const undo = await request("/api/import/batches/" + imported.body.data.batchId + "/revert", { method: "POST", body: "{}" });
  expect(undo.response.status).toBe(200);
  expect((await request(url)).body.data).toMatchObject({ stockQuantity: 1, photoVersions });
});
