"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { CATEGORY_OPTIONS_RESOURCE } from "@/services/modules/library/categories/categories-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

/** Every book category, one cache entry for the pickers, the filters and the names in a row. */
export function useBookCategories({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, CATEGORY_OPTIONS_RESOURCE),
    queryFn: () => Services.bookCategories.fetchAllCategories(),
    enabled,
  });
}
