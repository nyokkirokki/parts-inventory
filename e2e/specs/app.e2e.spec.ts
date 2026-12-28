import { expect, test, type APIRequestContext } from "@playwright/test";

const uniq = () => "E2E-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

async function getCategory(request: APIRequestContext) {
  const response = await request.get("/api/categories");
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  expect(payload.data.length).toBeGreaterThan(0);
  return payload.data[0] as { id: number; name: string };
}

async function seedPart(request: APIRequestContext, modelNumber: string, overrides: Record<string, unknown> = {}) {
  const category = await getCategory(request);
  const response = await request.post("/api/parts", {
    data: {
      categoryId: category.id,
      modelNumber,
      name: "Display name for " + modelNumber,
      stockQuantity: 10,
      lowStockThreshold: 2,
      ...overrides,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).data as { id: number; modelNumber: string };
}

async function partDetails(request: APIRequestContext, id: number) {
  const response = await request.get("/api/parts/" + id);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data;
}

test("Basic Auth protects both the SPA shell and the API", async ({ playwright, page, baseURL }) => {
  const anonymous = await playwright.request.newContext({
    baseURL,
    // Explicitly override credentials inherited from Playwright's global
    // httpCredentials config. Otherwise the "anonymous" probe can retry a
    // 401 with the valid E2E account and incorrectly appear to bypass auth.
    httpCredentials: {
      username: "not-the-e2e-user",
      password: "intentionally-invalid-password",
      send: "always",
    },
  });
  try {
    // Non-navigation requests for an unknown SPA path may be rejected by
    // the asset router as 404 before reaching Worker Basic Auth.
    const shell = await anonymous.get("/parts", {
      headers: { accept: "text/html", "sec-fetch-mode": "navigate" },
    });
    expect([401, 404]).toContain(shell.status());
    expect(await shell.text()).not.toContain('<div id="root"');
    expect((await anonymous.get("/api/parts")).status()).toBe(401);
    const authorizedIndex = await page.request.get("/");
    expect(authorizedIndex.ok()).toBeTruthy();
    const match = (await authorizedIndex.text()).match(/src="(\/assets\/[^"]+\.js)"/);
    if (!match) throw new Error("Built asset script missing from index.html");
    expect((await anonymous.get(match[1])).status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
  await page.goto("/parts");
  await expect(page.getByRole("heading", { name: "部品一覧" })).toBeVisible();
});

test("responsive navigation reaches part creation", async ({ page }, testInfo) => {
  await page.goto("/parts");
  await expect(page.getByRole("heading", { name: "部品一覧" })).toBeVisible();
  if (testInfo.project.name.startsWith("mobile")) {
    await page.getByRole("button", { name: "メニューを開く" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "新規作成" }).click();
  } else {
    await page.getByRole("link", { name: "新規作成" }).click();
  }
  await expect(page.getByRole("heading", { name: "部品登録" })).toBeVisible();
  await expect(page.getByLabel("型番")).toBeVisible();
});

test("creating and editing preserves the independent name and nullable price", async ({ page, request }) => {
  const model = uniq();
  await page.goto("/parts/new");
  await expect(page.getByRole("heading", { name: "部品登録" })).toBeVisible();
  await page.getByLabel("型番", { exact: true }).fill(model);
  await page.getByLabel("部品名", { exact: true }).fill("表示名を維持する");
  await page.getByLabel("在庫数", { exact: true }).fill("7");
  await page.getByLabel("説明", { exact: true }).fill("画面E2E");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(/\/parts\/\d+$/);
  const id = Number(new URL(page.url()).pathname.split("/").at(-1));
  const created = await partDetails(request, id);
  expect(created.name).toBe("表示名を維持する");
  expect(created.price).toBeNull();

  await page.getByRole("link", { name: "編集", exact: true }).click();
  await expect(page.getByLabel("価格")).toHaveValue("");
  await page.getByLabel("メモ", { exact: true }).fill("編集後も名称とNULL価格を保持");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/parts/" + id + "$"));
  const edited = await partDetails(request, id);
  expect(edited.name).toBe("表示名を維持する");
  expect(edited.price).toBeNull();
  expect(edited.memo).toBe("編集後も名称とNULL価格を保持");
  expect(edited.stockQuantity).toBe(7);
});

test("stock form updates the DB and shows an error for negative stock", async ({ page, request }) => {
  const item = await seedPart(request, uniq());
  await page.goto("/parts/" + item.id);
  const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "在庫数変更" }) });
  await expect(form).toBeVisible();

  await form.locator("select").selectOption("out");
  await form.locator('input[type="number"]').fill("4");
  await form.getByRole("button", { name: "反映" }).click();
  await expect.poll(async () => (await partDetails(request, item.id)).stockQuantity).toBe(6);

  await form.locator('input[type="number"]').fill("99");
  await form.getByRole("button", { name: "反映" }).click();
  await expect(form.getByText(/stock|在庫|negative/i).first()).toBeVisible();
  expect((await partDetails(request, item.id)).stockQuantity).toBe(6);
  const history = await partDetails(request, item.id);
  expect(history.movements.some((movement: { movementType: string; quantityDelta: number }) =>
    movement.movementType === "out" && movement.quantityDelta === -4)).toBeTruthy();
});

test("part search filters results by model number", async ({ page, request }) => {
  const model = uniq();
  await seedPart(request, model);
  await page.goto("/parts");
  await expect(page.getByRole("heading", { name: "部品一覧" })).toBeVisible();
  await page.getByPlaceholder("型番・メーカー・メモ・属性を検索").fill(model);
  await expect(page).toHaveURL(new RegExp("q=" + model));
  await expect(page.getByRole("link", { name: model, exact: true }).first()).toBeVisible();
});

test("JSON import from the screen persists a row and permits undo", async ({ page, request }) => {
  const model = uniq();
  const category = await getCategory(request);
  await page.goto("/import");
  await page.getByRole("button", { name: "JSON取り込み" }).click();
  await page.getByLabel("JSONインポート").fill(JSON.stringify([
    { category: category.name, model_number: model, name: "E2E imported part", stock_quantity: 8 },
  ]));
  await expect(page.getByText("1件の行を認識")).toBeVisible();
  await page.getByRole("button", { name: "インポート", exact: true }).click();
  await expect(page.getByText(/新規 1 件/)).toBeVisible();
  const listResponse = await request.get("/api/parts?q=" + encodeURIComponent(model));
  expect(listResponse.ok()).toBeTruthy();
  expect((await listResponse.json()).total).toBe(1);

  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "元に戻す" }).first().click();
  await expect(page.getByText(/取り消しました/)).toBeVisible();
  const after = await request.get("/api/parts?q=" + encodeURIComponent(model));
  expect((await after.json()).total).toBe(0);
});

test("JSON export displays a created part in the rendered screen", async ({ page, request }) => {
  const model = uniq();
  await seedPart(request, model);
  await page.goto("/export");
  await expect(page.getByRole("heading", { name: "エクスポート" })).toBeVisible();
  await page.getByRole("button", { name: "エクスポート開始" }).click();
  await expect(page.getByRole("heading", { name: "JSON 出力" })).toBeVisible();
  await expect(page.locator("textarea[readonly]")).toHaveValue(new RegExp(model));
});


test("React Router deep links and history survive navigation and reload", async ({ page }) => {
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "プロジェクト", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "新規作成" }).last().click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await expect(page.getByRole("heading", { name: "プロジェクト登録" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole("heading", { name: "プロジェクト", exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "プロジェクト登録" })).toBeVisible();
});

test("project BOM pricing survives create/edit and never consumes inventory", async ({ page, request }) => {
  const model = uniq();
  const part = await seedPart(request, model, { price: 125, stockQuantity: 10 });
  const name = "回帰BOM-" + model;

  await page.goto("/projects/new");
  await expect(page.getByRole("heading", { name: "プロジェクト登録" })).toBeVisible();
  await page.getByLabel("名前", { exact: true }).fill(name);
  await page.getByRole("button", { name: "部品を検索して追加" }).click();
  const picker = page.getByRole("dialog", { name: "部品を選択" });
  await picker.getByPlaceholder("例: ESP32、10kΩ、村田、SOT-23").fill(model);
  await expect(picker.getByText(model, { exact: true }).first()).toBeVisible();
  await picker.getByRole("button", { name: "この部品を追加" }).click();
  await picker.getByRole("button", { name: "閉じる" }).click();

  await page.getByLabel("必要数").fill("3");
  await page.getByRole("button", { name: "費用を追加" }).click();
  const costName = page.getByPlaceholder("名前", { exact: true });
  await costName.fill("加工代");
  await costName.locator("..").locator('input[type="number"]').fill("50");
  await expect(page.getByText("￥425", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/\d+$/);

  const id = Number(new URL(page.url()).pathname.split("/").at(-1));
  const created = await request.get("/api/projects/" + id);
  expect(created.ok()).toBeTruthy();
  const initial = (await created.json()).data;
  expect(initial.totals).toMatchObject({ partsCost: 375, costsTotal: 50, total: 425 });
  expect(initial.parts).toHaveLength(1);
  expect((await partDetails(request, part.id)).stockQuantity).toBe(10);

  await page.getByRole("link", { name: "編集", exact: true }).click();
  await expect(page.getByRole("heading", { name: "プロジェクト編集" })).toBeVisible();
  await page.getByLabel("必要数").fill("2");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/projects/" + id + "$"));

  const edited = await request.get("/api/projects/" + id);
  expect(edited.ok()).toBeTruthy();
  expect((await edited.json()).data.totals).toMatchObject({ partsCost: 250, costsTotal: 50, total: 300 });
  expect((await partDetails(request, part.id)).stockQuantity).toBe(10);
});

test("an unrecognized API path returns JSON 404 instead of the SPA shell", async ({ request }) => {
  const response = await request.get("/api/not-a-real-route-" + uniq());
  expect(response.status()).toBe(404);
  expect(response.headers()["content-type"]).toContain("application/json");
  const body = await response.json();
  expect(body.error.code).toBe("NOT_FOUND");
});

test("list deletion archives and permanently deletes through browser JSON requests", async ({page, request}) => {
  const model = uniq();
  const item = await seedPart(request, model);
  await page.goto("/parts?q=" + encodeURIComponent(model));
  await expect(page.getByRole("link", {name:model, exact:true}).first()).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  const [archived] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === "/api/parts/" + item.id && res.request().method() === "DELETE"),
    page.getByRole("button", {name:"削除",exact:true}).first().click(),
  ]);
  expect(archived.request().headers()["content-type"]).toContain("application/json");
  expect(archived.ok(), await archived.text()).toBeTruthy();
  await expect.poll(async () => (await partDetails(request,item.id)).archivedAt).toBeTruthy();
  await page.goto("/parts?q=" + encodeURIComponent(model) + "&archived=archived");
  await expect(page.getByRole("link",{name:model,exact:true}).first()).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  const [deleted] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === "/api/parts/" + item.id + "/permanent" && res.request().method() === "DELETE"),
    page.getByRole("button",{name:"完全削除",exact:true}).first().click(),
  ]);
  expect(deleted.request().headers()["content-type"]).toContain("application/json");
  expect(deleted.ok(), await deleted.text()).toBeTruthy();
  expect((await request.get("/api/parts/" + item.id)).status()).toBe(404);
});

test("genre cards drill down to child categories and preserve browser navigation", async ({ page, request }) => {
  const createCategory = async (name: string, parentId?: number) => {
    const response = await request.post("/api/categories", { data: { name, parentId } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data as { id: number; name: string };
  };
  const parent = await createCategory(uniq());
  const child = await createCategory(uniq(), parent.id);
  const standalone = await createCategory(uniq());
  const part = await seedPart(request, uniq(), {categoryId: child.id});
  const directPart = await seedPart(request, uniq(), {categoryId: parent.id});
  const outsidePart = await seedPart(request, uniq(), {categoryId: standalone.id});
  await page.goto("/find");
  await expect(page.getByRole("heading",{name:"ジャンルから探す"})).toBeVisible();
  await expect(page.getByRole("link",{name:new RegExp(child.name)})).toHaveCount(0);
  await page.getByRole("link",{name:new RegExp(parent.name)}).click();
  await expect(page).toHaveURL(new RegExp("/find\\?parentId=" + parent.id + "$"));
  await expect(page.getByRole("heading",{name:parent.name + " の子カテゴリ"})).toBeVisible();
  await expect(page.getByRole("link",{name:new RegExp(standalone.name)})).toHaveCount(0);
  const all = page.getByRole("link",{name:/^すべて/});
  await expect(all).toHaveAttribute("href","/parts?categoryId=" + parent.id);
  await expect(all).toContainText("2 点の在庫");
  await all.click();
  await expect(page.getByRole("link",{name:part.modelNumber,exact:true}).first()).toBeVisible();
  await expect(page.getByRole("link",{name:directPart.modelNumber,exact:true}).first()).toBeVisible();
  await expect(page.getByRole("link",{name:outsidePart.modelNumber,exact:true})).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading",{name:parent.name + " の子カテゴリ"})).toBeVisible();
  await page.reload();
  await page.getByRole("link",{name:new RegExp(child.name)}).click();
  await expect(page).toHaveURL(new RegExp("/parts\\?categoryId=" + child.id));
  await expect(page.getByRole("link",{name:part.modelNumber,exact:true}).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading",{name:parent.name + " の子カテゴリ"})).toBeVisible();
  await page.getByRole("link",{name:"親カテゴリ一覧へ戻る"}).click();
  await expect(page.getByRole("heading",{name:"電気的特性から探す"})).toBeVisible();
  await page.getByRole("link",{name:new RegExp(standalone.name)}).click();
  await expect(page).toHaveURL(new RegExp("/parts\\?categoryId=" + standalone.id));
});

test("retired warehouse is absent from navigation and cannot load assets", async ({ page, request }, testInfo) => {
  const retiredRequests: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/labs/warehouse-3d") || path === "/api/experiments/warehouse-3d") retiredRequests.push(path);
  });
  await page.goto("/parts");
  await expect(page.getByRole("heading", { name: "部品一覧" })).toBeVisible();
  if (testInfo.project.name.startsWith("mobile")) {
    await page.getByRole("button", { name: "メニューを開く" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "在庫一覧" })).toBeVisible();
  } else {
    await expect(page.locator("header").getByRole("link", { name: "在庫一覧" })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "3D倉庫（β）" })).toHaveCount(0);
  expect(retiredRequests).toEqual([]);
  for (const path of ["/labs/warehouse-3d/index.html", "/labs/warehouse-3d/game.js", "/api/experiments/warehouse-3d"]) {
    const response = await request.get(path, { headers: { accept: "text/html" } });
    expect(response.status()).toBe(404);
  }
});

test("three photos survive crop, cancellation, cover deletion and reload", async ({ page, request }) => {
  const model = uniq();
  await page.goto("/parts/new");
  await page.getByLabel("型番", { exact: true }).fill(model);
  const images = await page.evaluate(() => ["red", "green", "blue"].map(color => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 320;
    const context = canvas.getContext("2d")!;
    context.fillStyle = color;
    context.fillRect(0, 0, 640, 320);
    return canvas.toDataURL().split(",")[1];
  }));
  const files = images.map((value, i) => ({ name: i + ".png", mimeType: "image/png", buffer: Buffer.from(value, "base64") }));
  const picker = page.getByLabel("写真を追加");
  await picker.setInputFiles([...files, files[0]]);
  await expect(page.getByRole("alert")).toContainText("あと3枚");
  await picker.setInputFiles(files);
  const save = page.getByRole("button", { name: "保存", exact: true });
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "正方形に切り取る" }).click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "この写真を使う" }).click();
  await expect(picker).toHaveCount(0);
  const upload = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/parts"));
  await save.click();
  const photos = (await upload).postDataJSON().photos as Record<string, string>;
  expect(Object.keys(photos)).toEqual(["1", "2", "3"]);
  for (const jpeg of Object.values(photos)) {
    const bytes = Buffer.from(jpeg, "base64");
    expect(bytes.length).toBeLessThanOrEqual(12288);
    expect(bytes.readUInt16BE()).toBe(0xffd8);
  }
  await expect(page).toHaveURL(/\/parts\/\d+$/);
  const id = Number(new URL(page.url()).pathname.split("/").at(-1));
  const details = await partDetails(request, id);
  const pictures = page.getByRole("img", { name: "部品の写真" });
  await expect(pictures).toHaveCount(3);
  await expect.poll(() => pictures.evaluateAll(nodes => nodes.map(n => (n as HTMLImageElement).naturalHeight))).toEqual([160, 80, 80]);
  await page.getByRole("link", { name: "編集", exact: true }).click();
  await page.getByRole("button", { name: "トリミング" }).nth(1).click();
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  await page.getByRole("button", { name: "写真を外す" }).first().click();
  await save.click();
  await expect(page).toHaveURL(new RegExp("/parts/" + id + "$"));
  await page.reload();
  await expect(pictures).toHaveCount(2);
  const updated = await partDetails(request, id);
  expect(updated.thumbnailVersion).toBe(details.photoVersions[2]);
  expect(updated.photoVersions[3]).toBe(details.photoVersions[3]);
  await page.route("**/api/parts/thumbnails?*", route => route.abort(), { times: 1 });
  await page.goto("/parts?q=" + model);
  const row = page.locator("tr:visible, article:visible").filter({ hasText: model }).first();
  await row.scrollIntoViewIfNeeded();
  await row.getByRole("button", { name: "写真を再読み込み" }).click();
  await expect(page).toHaveURL(/parts\?q=/);
  await expect(row.getByRole("img")).toHaveCount(1);
  await expect(row.getByRole("img")).toHaveAttribute("src", "data:image/jpeg;base64," + photos[2]);
});

test("editing refreshes cached stock and refuses to overwrite a later change", async ({ page, request }) => {
  const item = await seedPart(request, uniq());
  const path = "/parts/" + item.id;
  const receive = async () => {
    const response = await request.post("/api" + path + "/stock", { data: { type: "in", quantity: 1 } });
    expect(response.ok()).toBeTruthy();
  };
  await page.goto(path);
  const edit = page.getByRole("link", { name: "編集", exact: true });
  await expect(edit).toBeVisible();
  await receive();
  await edit.click();
  await expect(page.getByLabel("在庫数", { exact: true })).toHaveValue("11");
  await receive();
  await page.getByLabel("メモ", { exact: true }).fill("下書き");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("編集中に部品が更新");
  await expect(page.getByRole("textbox", { name: "メモ", exact: true })).toHaveValue("下書き");
  expect((await partDetails(request, item.id)).stockQuantity).toBe(12);
});

test("loads the Excel parser only after selecting a workbook and renders its preview", async ({ page }) => {
  const parserRequests: string[] = [];
  page.on("request", request => {
    if (/\/assets\/xlsx-[^/]+\.js$/.test(request.url())) parserRequests.push(request.url());
  });
  await page.goto("/import");
  const file = page.locator('input[type="file"]');
  await expect(file).toBeVisible();
  expect(parserRequests).toHaveLength(0);
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["型番", "量"], ["LAZY-TEST", 7]]), "抵抗");
  await file.setInputFiles({
    name: "parts.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }),
  });
  await expect(page.getByText(/1個のテーブルを検出/)).toBeVisible();
  await expect(page.getByText("LAZY-TEST").first()).toBeVisible();
  expect(parserRequests).toHaveLength(1);
});

test("mounts only the active layout and keeps list data on resize", async ({ page, request }) => {
  const part = await seedPart(request, uniq());
  let loads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/parts") loads++; });
  await page.goto("/parts?q=" + part.modelNumber);
  const rows = page.locator("tbody tr").filter({ hasText: part.modelNumber });
  const cards = page.locator("article").filter({ hasText: part.modelNumber });
  await expect(rows.or(cards)).toHaveCount(1);
  const before = loads;
  for (const width of [767, 768, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(width < 768 ? cards : rows).toBeVisible();
    await expect(width < 768 ? rows : cards).toHaveCount(0);
  }
  expect(loads).toBe(before);
});

test("opens a read-only preview while loading and returns to the same search", async ({ page, request }) => {
  const model = uniq();
  const item = await seedPart(request, model);
  await page.goto("/parts?q=" + model);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url => url.pathname === "/api/parts/" + item.id, async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.getByRole("link", { name: model, exact: true }).first().click();
    await expect(page.getByRole("heading", { name: model, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "在庫数変更" })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: "在庫数変更" })).toBeVisible();
  await page.getByRole("link", { name: "一覧へ戻る" }).click();
  await expect(page.getByRole("textbox", { name: "部品を検索" })).toHaveValue(model);
});

test("can recover when a lazy route bundle is unavailable", async ({ page }) => {
  await page.route("**/assets/PartCreatePage-*.js", route => route.abort(), { times: 1 });
  await page.goto("/parts/new");
  await page.getByRole("alert").getByRole("button", { name: "再読み込み" }).click();
  await expect(page.getByRole("heading", { name: "部品登録" })).toBeVisible();
});
