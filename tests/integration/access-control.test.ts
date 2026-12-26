import { afterEach, expect, it, vi } from "vitest";
import worker from "../../src/worker";
import { authHeader, createTestClient } from "./harness";

afterEach(() => vi.restoreAllMocks());

function setup() {
  const client = createTestClient({
    BASIC_AUTH_EDITOR_USER: "edit", BASIC_AUTH_EDITOR_PASSWORD: "edit-only",
    BASIC_AUTH_VIEWER_USER: "read", BASIC_AUTH_VIEWER_PASSWORD: "read-only",
  });
  const send = (authorization: string, path = "/api/health", method = "GET", ip = "192.0.2.1") =>
    client.raw(path, { method, headers: { authorization, "cf-connecting-ip": ip } });
  return { ...client, send };
}

const bad = authHeader("inventory","invalid");
const editor = authHeader("edit","edit-only");
const viewer = authHeader("read","read-only");

it("blocks the tenth failure across paths and roles without leaking or extending the wait", async () => {
  const { send } = setup();
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  for (let i=0; i<12; i++) expect((await send("")).status).toBe(401);
  for (let i=0; i<9; i++) expect((await send(bad, "/")).status).toBe(401);
  expect((await send(viewer)).status).toBe(200);
  clock.mockReturnValue(start + 59_999);
  const blocked = await send("Basic !!!", "/assets/app.js");
  expect(blocked.status).toBe(429);
  expect(blocked.headers.has("retry-after")).toBe(false);
  expect(blocked.headers.has("www-authenticate")).toBe(false);
  expect(await blocked.text()).not.toMatch(/[0-9]|分|秒/);
  expect((await send(authHeader())).status).toBe(429);
  expect((await send(editor,"/api/health","GET","192.0.2.2")).status).toBe(200);
  clock.mockReturnValue(start + 59_999 + 599_999);
  expect((await send(bad)).status).toBe(429);
  expect((await send(editor)).status).toBe(429);
  clock.mockReturnValue(start + 59_999 + 600_000);
  expect((await send(authHeader())).status).toBe(200);
  expect((await send(bad)).status).toBe(401);
});

it("expires attempts at the sliding boundary and serializes concurrent failures", async () => {
  const { send } = setup();
  const start = Date.now();
  const clock = vi.spyOn(Date,"now").mockReturnValue(start);
  await send(bad);
  clock.mockReturnValue(start + 45_000);
  for (let i=0; i<8; i++) await send(bad);
  clock.mockReturnValue(start + 60_000);
  const replies = await Promise.all([send(bad),send(bad),send(bad)]);
  expect(replies.map(r => r.status).sort()).toEqual([401,429,429]);
});

it("applies the role policy on the API, including exports, imports and deletion", async () => {
  const { send, request } = setup();
  for (const [auth,role] of [[authHeader(),"admin"],[editor,"editor"],[viewer,"viewer"]]) {
    expect(await (await send(auth,"/api/session")).json()).toEqual({data:{role}});
    expect((await send(auth,"/api/parts")).status).toBe(200);
  }
  for (const auth of [viewer,editor]) {
    for (const [path,method] of [["export/parts","GET"],["import/batches","GET"],["parts/2","DELETE"],
      ["parts/bulk/update","POST"],["categories/1/configuration","PUT"],["projects/1","DELETE"]]) {
      expect((await send(auth,"/api/"+path,method)).status).toBe(403);
    }
    expect((await send(auth,"/api/logout","POST")).status).toBe(401);
  }
  expect((await send(viewer,"/api/parts","POST")).status).toBe(403);
  expect((await send(viewer,"/api/parts/1/stock","POST")).status).toBe(403);
  const cat = await request("/api/categories",{method:"POST",body:JSON.stringify({name:"Roles"})});
  const part = await request("/api/parts",{method:"POST",headers:{authorization:editor},
    body:JSON.stringify({categoryId:cat.body.data.id,name:"R",modelNumber:"R1",stockQuantity:1})});
  expect(part.response.status).toBe(201);
});

it("does not grant access to duplicate or incomplete accounts", async () => {
  for (const user of ["inventory", ""]) {
    const c = createTestClient({BASIC_AUTH_EDITOR_USER:user,BASIC_AUTH_EDITOR_PASSWORD:"secret"});
    expect((await c.raw("/api/session")).status).toBe(500);
  }
});

it("cleans expired reports and rate records without requiring a new submission", async () => {
  const { db, send } = setup();
  await db.exec("INSERT INTO bug_reports(title,description,created_at) VALUES ('old','x',datetime('now','-91 days')),('recent','y',datetime('now','-89 days'))");
  await db.exec("INSERT INTO auth_limits VALUES ('old','[]',0,0)");
  for (let i=0; i<10; i++) await send(bad);
  await worker.scheduled({} as ScheduledController, {DB:db as unknown as D1Database});
  expect((await db.prepare("SELECT title FROM bug_reports").all()).results).toEqual([{title:"recent"}]);
  expect((await db.prepare("SELECT COUNT(*) AS n FROM auth_limits").first())).toEqual({n:1});
  expect((await send(authHeader())).status).toBe(429);
});
