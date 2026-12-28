// Filter changes always start on page one. Keep unrelated multi-value keys intact.
export function updatePartsFilters(params: URLSearchParams, changes: Record<string, string | null | undefined>) {
  const next = new URLSearchParams(params);
  next.delete("page");
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  if ("categoryId" in changes) {
    next.delete("attrs");
    if (/^(?:mixed_)?attr_/.test(next.get("sort") ?? "")) {
      next.delete("sort");
      next.delete("direction");
    }
  }
  return next;
}

export function toggleSearchParamValue(params: URLSearchParams, key: string, value: string): URLSearchParams {
  const next = updatePartsFilters(params, {});
  const values = next.getAll(key);
  next.delete(key);

  const nextValues = values.includes(value) ? values.filter((currentValue) => currentValue !== value) : [...values, value];
  for (const nextValue of nextValues) next.append(key, nextValue);

  return next;
}

export function partsOverviewQuery(search: URLSearchParams) {
  const query = new URLSearchParams(search);
  if (!query.get("pageSize")) query.set("pageSize", localStorage.getItem("parts_page_size") ?? "50");
  query.set("overview", "1");
  return query;
}

// Clamp to the server's actual page count after deletion, preserving all filters.
export function clampPartsPage(params: URLSearchParams, total: number, pageSize: number): URLSearchParams | null {
  const requested = Number(params.get("page") ?? "1");
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (requested <= last) return null;
  const next = new URLSearchParams(params);
  if (last === 1) next.delete("page");
  else next.set("page", String(last));
  return next;
}

// Mixed-category views do not support per-category specification filters or sorting.
export function clearMixedCategorySpecFilters(params: URLSearchParams): URLSearchParams | null {
  const attributeSort = params.get("sort")?.startsWith("attr_");
  if (!params.has("attrs") && !attributeSort) return null;
  const next = new URLSearchParams(params);
  next.delete("attrs");
  if (attributeSort) { next.delete("sort"); next.delete("direction"); }
  next.delete("page");
  return next;
}
