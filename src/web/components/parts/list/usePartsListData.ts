import { useEffect, useState } from "react";
import type { SetURLSearchParams } from "react-router-dom";
import type { Category, CategoryListHeader, PartStatus, Tag } from "@shared/types";
import { apiClient } from "../../../lib/api-client";
import { clampPartsPage, clearMixedCategorySpecFilters } from "../../../lib/url-filters";

export function usePartsListData(searchParams: URLSearchParams, setSearchParams: SetURLSearchParams, revision: number) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof apiClient.listParts>> & { query: URLSearchParams; revision: number }>();
  const [categories, setCategories] = useState<Category[]>([]);
  const [customHeaders, setCustomHeaders] = useState<CategoryListHeader[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [statuses, setStatuses] = useState<PartStatus[]>([]);
  const [isLoading, setIsLoading] = useState(true);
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
    setIsLoading(true);
    setError("");
    const next = new URLSearchParams(searchParams);
    if (!next.get("pageSize")) next.set("pageSize", localStorage.getItem("parts_page_size") ?? "50");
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
        const query = new URLSearchParams(next);
        query.set("overview", "1");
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
