"use client";

import { useMemo } from "react";

import { BOOK_KEYS } from "@/features/library/library-permissions";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { categoryOptions } from "@/services/modules/library/categories/categories-helper";

const NO_OPTIONS: { id: string; name: string }[] = [];

/** The campuses and categories an audit covers one of. Each list is requested only with its own
 * read key. */
export function useAuditReferences() {
  const { data: currentUser } = useCurrentUser();
  const campuses = useCampuses({ enabled: hasPermission(currentUser, "school.campus.view") });
  const categories = useBookCategories({ enabled: hasPermission(currentUser, BOOK_KEYS.view) });

  return {
    campuses: campuses.data ?? NO_OPTIONS,
    isCampusError: campuses.isError,
    categories: useMemo(() => categoryOptions(categories.data ?? []), [categories.data]),
    isCategoryError: categories.isError,
  };
}
