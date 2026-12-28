import { useEffect, useState } from "react";
import type { SetURLSearchParams } from "react-router-dom";
import type { Category, CategoryListHeader, PartStatus, Tag } from "@shared/types";
import { apiClient } from "../../../lib/api-client";
import { partsOverviewQuery, clampPartsPage, clearMixedCategorySpecFilters } from "../../../lib/url-filters";

export function usePartsListData(searchParams: URLSearchParams, setSearchParams: SetURLSearchParams, revision: number) {
  type Page = Awaited<ReturnType<typeof apiClient.listParts>> & { query: URLSearchParams; revision: number };
  const [page, setPage] = useState<Page | undefined>(() => {
    const cached = apiClient.peekList(partsOverviewQuery(searchParams));
    return cached && { ...cached, query: searchParams, revision };
  });
  const [categories, setCategories] = useState<Category[]>(() => apiClient.peekCategories() ?? []);
  const [customHeaders, setCustomHeaders] = useState<CategoryListHeader[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [statuses, setStatuses] = useState<PartStatus[]>([]);
  const [isLoading, setIsLoading] = useState(!page || !categories.length || searchParams.has("categoryId"));
  const [error, setError] = useState("");
  const [mixedCategory, setMixedCategory] = useState(false);
  const [filterError, setFilterError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiClient.listTags(), apiClient.listStatuses()]).then(([tagData, statusData]) => {
      if (cancelled) return;
      setTags(tagData);
      setStatuses(statusData);
    }).catch(() => {
      if (!cancelled) setFilterError("タグ・ステータスの取得に失敗しました。");
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError("");
    const query = partsOverviewQuery(searchParams);
    setIsLoading(searchParams.has("categoryId") || !apiClient.peekList(query) || !apiClient.peekCategories());
    const next = new URLSearchParams(query);
    next.delete("overview");
    const categoryId = next.get("categoryId");
    void (async () => {
      try {
        const categoriesRequest = apiClient.listCategories();
        const isMixed = (rows: Category[]) => !!categoryId && rows.some(c => c.parentId === Number(categoryId));
        // Only category-specific conditions depend on the category hierarchy.
        const cleaned = categoryId && clearMixedCategorySpecFilters(next);
        if (cleaned && isMixed(await categoriesRequest)) {
          if (!cancelled) setSearchParams(cleaned, { replace: true });
          return;
        }
        if (cancelled) return;
        const [categoryData, partData, headers] = await Promise.all([
          categoriesRequest,
          apiClient.listParts(query),
          categoryId ? apiClient.listCategoryHeaders(Number(categoryId)) : [],
        ]);
        if (cancelled) return;
        const clamped = clampPartsPage(next, partData.total, partData.pageSize);
        if (clamped) {
          setSearchParams(clamped, { replace: true });
          return;
        }
        setPage({ ...partData, query: searchParams, revision });
        setCategories(categoryData);
        setMixedCategory(isMixed(categoryData));
        setCustomHeaders(headers);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "一覧の取得に失敗しました。");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [searchParams, revision, setSearchParams]);

  return {
    selectionDisabled: isLoading || page?.query !== searchParams || page.revision !== revision,
    parts: page?.items ?? [],
    totalCount: page?.total ?? 0,
    stats: page?.overview?.stats ?? null,
    recentParts: page?.overview?.recent ?? [],
    categories, customHeaders, tags, statuses, mixedCategory, isLoading,
    error: error || filterError,
  };
}
