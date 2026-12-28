import { useEffect, useState } from "react";
import type { SetURLSearchParams } from "react-router-dom";
import type { Category, CategoryListHeader, PartStatus, Tag } from "@shared/types";
import { apiClient } from "../../../lib/api-client";
import { clampPartsPage, clearMixedCategorySpecFilters } from "../../../lib/url-filters";

export function usePartsListData(searchParams: URLSearchParams, setSearchParams: SetURLSearchParams, revision: number) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof apiClient.listParts>>>();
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
        const categoryData = await apiClient.listCategories();
        if (cancelled) return;
        const children = categoryId ? categoryData.filter((c) => c.parentId === Number(categoryId)) : [];
        const mixed = children.length > 0;
        const cleaned = mixed ? clearMixedCategorySpecFilters(next) : null;
        if (cleaned) {
          setSearchParams(cleaned, { replace: true });
          return;
        }
        const query = new URLSearchParams(next);
        query.set("overview", "1");
        const partData = await apiClient.listParts(query);
        if (cancelled) return;
        const clamped = clampPartsPage(next, partData.total, partData.pageSize);
        if (clamped) {
          setSearchParams(clamped, { replace: true });
          return;
        }
        // The selected category owns its list configuration, even when its
        // inventory includes descendants. Never merge other categories' headers.
        const headers = categoryId ? await apiClient.listCategoryHeaders(Number(categoryId)) : [];
        if (cancelled) return;
        setPage(partData);
        setCategories(categoryData);
        setMixedCategory(mixed);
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
    parts: page?.items ?? [],
    totalCount: page?.total ?? 0,
    stats: page?.overview?.stats ?? null,
    recentParts: page?.overview?.recent ?? [],
    categories, customHeaders, tags, statuses, mixedCategory, isLoading,
    error: error || filterError,
  };
}
