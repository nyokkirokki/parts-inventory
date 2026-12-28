import type { AccessRole } from "@shared/access";
import type { PartsOverview, AttributeDefinition, BugReport, Category, CategoryListHeader, PartDetail, PartsAnalytics, PartStatus, PartSummary, PartWriteInput, ProjectDetail, ProjectSummary, ProjectWriteInput, Tag } from "@shared/types";

type ApiEnvelope<T> = { data: T };
type ApiErrorBody = { error?: { code?: string; message?: string; issues?: unknown; details?: unknown } };

export type ImportBatchSummary = {
  id: number;
  mode: string;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  createdAt: string;
  revertedAt: string | null;
  revertable: boolean;
};

export type BulkUpdatePartsInput = Partial<
  Pick<PartWriteInput, "categoryId" | "manufacturer" | "footprint" | "locationName" | "caseNumber" | "lowStockThreshold" | "statusId">
>;

export type BugReportInput = {
  title: string;
  description: string;
  stepsToReproduce?: string;
  expectedBehavior?: string;
  actualBehavior?: string;
  severity?: "low" | "normal" | "high" | "critical";
};

// --- In-memory cache (resource-aware TTL + stale-while-revalidate + request coalescing) ---
const DEFAULT_TTL_MS = 30_000;
// 期限切れ後もこの猶予内なら古い値を即返しつつ裏で再取得する（stale-while-revalidate）。
const STALE_GRACE_MS = 5 * 60_000;

// リソース別の鮮度(TTL)。先頭から最初にマッチしたものを採用するため、
// 具体的なパス(stats/analytics 等)を /api/parts より前に並べる。
const TTL_RULES: { pattern: RegExp; ttl: number }[] = [
  { pattern: /^\/api\/(categories|tags|locations|statuses)\b/, ttl: 5 * 60_000 },
  { pattern: /^\/api\/parts\/(stats|analytics)\b/, ttl: 60_000 },
  { pattern: /^\/api\/parts\/attribute-values\b/, ttl: 60_000 },
  { pattern: /^\/api\/parts\b/, ttl: 30_000 },
];

function ttlFor(pathname: string): number {
  for (const rule of TTL_RULES) if (rule.pattern.test(pathname)) return rule.ttl;
  return DEFAULT_TTL_MS;
}

// Aggregate endpoints ignore ordering and pagination. Keep their cache keys
// stable while users navigate pages or change the list sort.
function aggregateSearchParams(search: URLSearchParams): URLSearchParams {
  const filters = new URLSearchParams(search);
  for (const key of ["sort", "direction", "page", "pageSize"]) filters.delete(key);
  return filters;
}

function pathnameOf(path: string): string {
  const i = path.indexOf("?");
  return i < 0 ? path : path.slice(0, i);
}

// クエリ順の違いで別キー扱いにならないよう、パラメータをソートして正規化する。
function cacheKey(path: string): string {
  const i = path.indexOf("?");
  if (i < 0) return path;
  const params = new URLSearchParams(path.slice(i + 1));
  params.sort();
  const query = params.toString();
  return query ? `${path.slice(0, i)}?${query}` : path.slice(0, i);
}

interface CacheEntry {
  data: unknown;
  freshUntil: number;
  staleUntil: number;
}

const MAX_CACHE_ENTRIES = 96;
const cache = new Map<string, CacheEntry>();
// Only the promise currently registered for a key may populate its cache.
const inflight = new Map<string, Promise<unknown>>();

function setCacheEntry(key: string, data: unknown, ttl: number): void {
  const now = Date.now();
  cache.delete(key);
  if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, { data, freshUntil: now + ttl, staleUntil: now + ttl + STALE_GRACE_MS });
}

function fresh<T>(path: string): T | undefined {
  const entry = cache.get(cacheKey(path));
  if (entry && entry.freshUntil > Date.now()) return entry.data as T;
}

type PageBody = { data: PartSummary[]; total: number; page: number; pageSize: number; overview?: PartsOverview };

function listPath(query: URLSearchParams) {
  const params = new URLSearchParams(query);
  if (params.get("overview") === "1") params.set("compact", "1");
  return `/api/parts?${params}`;
}

function toPage(body: PageBody) {
  return { items: body.data, total: body.total, page: body.page, pageSize: body.pageSize, overview: body.overview };
}

function invalidateCache(prefix: string, stockPart?: string): void {
  for (const entries of [cache, inflight]) {
    for (const key of entries.keys()) {
      // A quantity change cannot alter another part's detail or alternative links.
      const detail = stockPart && /^\/api\/parts\/(\d+)(?:[/?]|$)/.exec(key);
      if (detail && detail[1] !== stockPart) continue;
      if (key.startsWith(prefix)) entries.delete(key);
    }
  }
}

export function invalidateAllCache(): void {
  cache.clear();
  inflight.clear();
}

// --- Request helper ---

function formatApiError(body: ApiErrorBody | null): string {
  const error = body?.error;
  if (!error) return "API error";
  const issues = Array.isArray(error.issues)
    ? ` ${error.issues.map((issue) => {
        if (typeof issue !== "object" || issue === null) return "";
        const path = "path" in issue && Array.isArray(issue.path) ? issue.path.join(".") : "";
        const message = "message" in issue ? String(issue.message) : "";
        return [path, message].filter(Boolean).join(": ");
      }).filter(Boolean).join(" / ")}`
    : "";
  return `${error.message ?? "API error"}${issues}`;
}

export class ApiError extends Error {
  constructor(message: string, public code?: string, public status?: number, public details?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

async function fetchJson<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body = await response.json().catch(() => null) as (T & ApiErrorBody) | null;
  if (!response.ok) throw new ApiError(formatApiError(body), body?.error?.code, response.status, body?.error?.details);
  return body as T;
}

function fetchAndCache<T>(key: string, path: string, init: RequestInit): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;

  const pending = fetchJson<T>(path, init).then(body => {
    if (inflight.get(key) === pending) setCacheEntry(key, body, ttlFor(pathnameOf(path)));
    return body;
  }).finally(() => {
    if (inflight.get(key) === pending) inflight.delete(key);
  });
  inflight.set(key, pending);
  return pending;
}

/**
 * Core fetch helper. Returns the full response body (envelope or otherwise).
 * GETはリソース別TTL＋stale-while-revalidate＋request coalescingでキャッシュし、
 * ミューテーション時は関連セグメントを無効化する。
 */
async function requestBody<TBody>(path: string, init: RequestInit = {}): Promise<TBody> {
  const method = init.method?.toUpperCase() ?? "GET";
  const headers = new Headers(init.headers);
  // Workers can expose an empty mutation body as a stream. Always declare JSON for writes.
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) || init.body) headers.set("content-type", "application/json");
  const fetchInit = { ...init, headers };

  if (method !== "GET") {
    const body = await fetchJson<TBody>(path, fetchInit);
    const segment = path.replace(/^\/api\//, "").split(/[/?]/)[0];
    const stockPart = /^\/api\/parts\/(\d+)\/stock$/.exec(pathnameOf(path))?.[1];
    invalidateCache(`/api/${segment}`, stockPart);
    if (segment !== "parts") invalidateCache("/api/parts");
    // Part edits and imports also affect project costs and category counts.
    if (segment === "parts" || segment === "import") {
      invalidateCache("/api/projects");
      invalidateCache("/api/categories");
    }
    if (segment === "import") invalidateCache("/api/tags");
    return body;
  }

  const key = cacheKey(path);
  // Never render a stale input type or column after a configuration edit
  // in another tab. Concurrent reads still share the in-flight request.
  if (init.cache === "no-store") {
    return fetchAndCache<TBody>(key, path, fetchInit);
  }
  const entry = cache.get(key);
  const now = Date.now();

  if (entry && now < entry.freshUntil) {
    cache.delete(key);
    cache.set(key, entry);
    return entry.data as TBody;
  }

  if (entry && now < entry.staleUntil) {
    // 古い値を即返しつつ、裏で再取得してキャッシュを更新する。
    void fetchAndCache<TBody>(key, path, fetchInit).catch(() => {});
    return entry.data as TBody;
  }

  return fetchAndCache<TBody>(key, path, fetchInit);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const body = await requestBody<ApiEnvelope<T>>(path, init);
  return body.data;
}

function write<T>(method: "POST" | "PUT", path: string, data: unknown) {
  return request<T>(path, { method, body: JSON.stringify(data) });
}

export const movementPageSize = 30;

export const apiClient = {
  peekList(search: URLSearchParams) {
    const body = fresh<PageBody>(listPath(search));
    return body && toPage(body);
  },
  peekCategories() {
    return fresh<ApiEnvelope<Category[]>>("/api/categories")?.data;
  },
  async session(): Promise<{ role: AccessRole }> {
    const body = await requestBody<ApiEnvelope<{ role: AccessRole }>>("/api/session", {
      cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    const role = body?.data?.role;
    if (role !== "admin" && role !== "editor" && role !== "viewer") {
      throw new ApiError("権限情報を確認できませんでした。");
    }
    return { role };
  },
  createBugReport(input: BugReportInput) {
    return write<BugReport>("POST", "/api/bug-reports", input);
  },
  async listParts(search: URLSearchParams): Promise<{
    items: PartSummary[]; total: number; page: number; pageSize: number; overview?: PartsOverview;
  }> {
    const url = listPath(search);
    // A background refresh alone cannot update the already mounted table.
    const expired = search.get("overview") === "1" && !fresh(url);
    return toPage(await requestBody<PageBody>(url, expired ? { cache: "no-store" } : {}));
  },
  listAttributeValues(key: string) {
    return request<{ value: string; unit: string | null; count: number }[]>(`/api/parts/attribute-values?key=${encodeURIComponent(key)}`);
  },
  getPart(id: number, refresh = false) {
    const path = `/api/parts/${id}?movementLimit=${movementPageSize + 1}`;
    // Expired inventory must be revalidated before enabling writes.
    return request<PartDetail>(path, refresh || !fresh(path) ? { cache: "no-store" } : {});
  },
  olderMovements(id: number, before: number) {
    return request<PartDetail["movements"]>(`/api/parts/${id}/movements?limit=${movementPageSize + 1}&before=${before}`);
  },
  createPart(input: PartWriteInput) {
    return write<PartDetail>("POST", "/api/parts", input);
  },
  updatePart(id: number, input: PartWriteInput) {
    return write<PartDetail>("PUT", `/api/parts/${id}`, input);
  },
  deletePart(id: number) {
    return request<{ ok: true }>(`/api/parts/${id}`, { method: "DELETE" });
  },
  bulkArchiveParts(ids: number[]) {
    return write<{ ok: true }>("POST", "/api/parts/bulk/archive", { ids });
  },
  bulkUpdateParts(ids: number[], data: BulkUpdatePartsInput) {
    return write<{ ok: true }>("POST", "/api/parts/bulk/update", { ids, data });
  },
  restorePart(id: number) {
    return write<{ ok: true }>("POST", `/api/parts/${id}/restore`, {});
  },
  permanentlyDeletePart(id: number) {
    return request<{ ok: true }>(`/api/parts/${id}/permanent`, { method: "DELETE" });
  },
  changeStock(id: number, input: { type: "in" | "out" | "set" | "adjustment" | "use" | "dispose"; quantity: number; reason?: string; memo?: string }) {
    return write<PartDetail>("POST", `/api/parts/${id}/stock?movementLimit=${movementPageSize + 1}`, input);
  },
  listCategories() {
    return request<Category[]>("/api/categories");
  },
  createCategory(input: { name: string; slug?: string; parentId?: number | null }) {
    return write<Category>("POST", "/api/categories", input);
  },
  updateCategory(id: number, input: { name: string; slug?: string; parentId?: number | null }) {
    return write<Category>("PUT", `/api/categories/${id}`, input);
  },
  deleteCategory(id: number, options?: { force?: boolean }) {
    const query = options?.force ? "?force=true" : "";
    return request<{ ok: true }>(`/api/categories/${id}${query}`, { method: "DELETE" });
  },
  listFreeAttributes(id: number) {
    return request<{key: string; label: string; unit: string | null}[]>(`/api/categories/${id}/free-attributes`, {cache:"no-store"});
  },
  listCategoryAttributes(id: number, refresh = true) {
    return request<AttributeDefinition[]>(`/api/categories/${id}/attributes`, refresh ? {cache:"no-store"} : {});
  },
  updateCategoryAttributes(id: number, input: Partial<AttributeDefinition>[]) {
    return write<{ ok: true }>("PUT", `/api/categories/${id}/attributes`, input);
  },
  listCategoryHeaders(id: number) {
    return request<CategoryListHeader[]>(`/api/categories/${id}/headers`, {cache:"no-store"});
  },
  updateCategoryHeaders(id: number, input: Partial<CategoryListHeader>[]) {
    return write<{ ok: true }>("PUT", `/api/categories/${id}/headers`, input);
  },
  updateCategoryConfiguration(id: number, input: { deleteAttributeIds?: number[]; attributes: Partial<AttributeDefinition>[]; headers: (Omit<Partial<CategoryListHeader>, "attributeDefinitionId"> & { attributeIndex?: number })[] }) {
    return write<{ ok: true }>("PUT", `/api/categories/${id}/configuration`, input);
  },
  deleteLocation(id: number) {
    return request<{ ok: true }>(`/api/locations/${id}`, { method: "DELETE" });
  },
  listTags() {
    return request<Tag[]>("/api/tags");
  },
  createTag(input: { name: string; slug?: string }) {
    return write<Tag>("POST", "/api/tags", input);
  },
  updateTag(id: number, input: { name: string; slug?: string }) {
    return write<Tag>("PUT", `/api/tags/${id}`, input);
  },
  deleteTag(id: number) {
    return request<{ ok: true }>(`/api/tags/${id}`, { method: "DELETE" });
  },
  listProjects(partId?: number) {
    return request<ProjectSummary[]>(partId ? `/api/projects?partId=${partId}` : "/api/projects");
  },
  getProject(id: number) {
    return request<ProjectDetail>(`/api/projects/${id}`);
  },
  createProject(input: ProjectWriteInput) {
    return write<ProjectDetail>("POST", "/api/projects", input);
  },
  updateProject(id: number, input: ProjectWriteInput) {
    return write<ProjectDetail>("PUT", `/api/projects/${id}`, input);
  },
  addPartToProject(id: number, input: { partId: number; quantityRequired: number; memo?: string | null }) {
    return write<ProjectDetail>("POST", `/api/projects/${id}/parts`, input);
  },
  deleteProject(id: number) {
    return request<{ ok: true }>(`/api/projects/${id}`, { method: "DELETE" });
  },
  listStatuses() {
    return request<PartStatus[]>("/api/statuses");
  },
  createStatus(input: { name: string; slug?: string; color?: string; sortOrder?: number }) {
    return write<PartStatus>("POST", "/api/statuses", input);
  },
  updateStatus(id: number, input: { name: string; slug?: string; color?: string; sortOrder?: number }) {
    return write<PartStatus>("PUT", `/api/statuses/${id}`, input);
  },
  deleteStatus(id: number) {
    return request<{ ok: true }>(`/api/statuses/${id}`, { method: "DELETE" });
  },
  importParts(rows: unknown[], mode: "skip" | "update" = "skip") {
    return write<{ batchId: number | null; created: number; updated: number; skipped: number; failed: number; errors: { row: number; error: string }[] }>(
      "POST", "/api/import/parts", { rows, mode },
    );
  },
  listImportBatches() {
    return request<ImportBatchSummary[]>("/api/import/batches");
  },
  revertImportBatch(id: number) {
    return write<{ deleted: number; restored: number; failed: number }>("POST", `/api/import/batches/${id}/revert`, {});
  },
  getPartsStats(search: URLSearchParams) {
    return request<PartsAnalytics["totals"]>(`/api/parts/stats?${aggregateSearchParams(search)}`);
  },
  getPartsAnalytics(search: URLSearchParams) {
    return request<PartsAnalytics>(`/api/parts/analytics?${aggregateSearchParams(search).toString()}`);
  },
};
