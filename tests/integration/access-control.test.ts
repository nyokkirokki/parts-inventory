import { expect, it } from "vitest";
import worker from "../../src/worker";
import { authHeader, createTestClient } from "./harness";

function setup() {
  const client = createTestClient({
    BASIC_AUTH_EDITOR_USER: "edit", BASIC_AUTH_EDITOR_PASSWORD: "edit-only",
    BASIC_AUTH_VIEWER_USER: "read", BASIC_AUTH_VIEWER_PASSWORD: "read-only",
  });
  const send = (authorization: string, path = "/api/health", method = "GET") =>
    client.raw(path, { method, headers: { authorization } });
  return { ...client, send };
}

const bad = authHeader("inventory","invalid");
const editor = authHeader("edit","edit-only");
const viewer = authHeader("read","read-only");

it("checks Basic credentials without D1 or a failure lockout", async () => {
  const env = {
    BASIC_AUTH_USER: "inventory", BASIC_AUTH_PASSWORD: "inventory-pass",
    get DB(): D1Database { throw new Error("Authentication must not access D1"); },
  };
  const session = (authorization: string) => worker.fetch(
    new Request("https://inventory.test/api/session", { headers: { authorization } }), env,
  );
  for (let i = 0; i < 11; i++) expect((await session(bad)).status).toBe(401);
  expect(await (await session(authHeader())).json()).toEqual({data:{role:"admin"}});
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

it.each(["inventory", "", "bad:name"])("isolates an invalid editor account (%s)", async user => {
  const c = createTestClient({
    BASIC_AUTH_EDITOR_USER:user, BASIC_AUTH_EDITOR_PASSWORD:"secret",
    BASIC_AUTH_VIEWER_USER:"read", BASIC_AUTH_VIEWER_PASSWORD:"read-only",
  });
  const session = (authorization: string) => c.raw("/api/session", {headers:{authorization}});
  expect(await (await session(authHeader())).json()).toEqual({data:{role:"admin"}});
  expect(await (await session(viewer)).json()).toEqual({data:{role:"viewer"}});
  expect((await session(authHeader(user,"secret"))).status).toBe(401);
});

it("disables both ambiguous optional accounts but keeps the administrator", async () => {
  const c = createTestClient({
    BASIC_AUTH_EDITOR_USER:"same", BASIC_AUTH_EDITOR_PASSWORD:"a",
    BASIC_AUTH_VIEWER_USER:" same ", BASIC_AUTH_VIEWER_PASSWORD:"b",
  });
  for (const pass of ["a","b"]) {
    expect((await c.raw("/api/session",{headers:{authorization:authHeader("same",pass)}})).status).toBe(401);
  }
  expect((await c.raw("/api/session")).status).toBe(200);
});

it("requires a valid administrator even if a viewer exists", async () => {
  const c = createTestClient({BASIC_AUTH_USER:"bad:name", BASIC_AUTH_VIEWER_USER:"read", BASIC_AUTH_VIEWER_PASSWORD:"read-only"});
  expect((await c.raw("/api/session",{headers:{authorization:viewer}})).status).toBe(500);
});

it("cleans expired reports without requiring a new submission", async () => {
  const { db } = setup();
  await db.exec("INSERT INTO bug_reports(title,description,created_at) VALUES ('old','x',datetime('now','-91 days')),('recent','y',datetime('now','-89 days'))");
  await worker.scheduled({} as ScheduledController, {DB:db as unknown as D1Database});
  expect((await db.prepare("SELECT title FROM bug_reports").all()).results).toEqual([{title:"recent"}]);
});
