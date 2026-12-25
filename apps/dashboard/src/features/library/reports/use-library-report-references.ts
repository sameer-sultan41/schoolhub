"use client";

import { useMemo } from "react";

import { BOOK_KEYS } from "@/features/library/library-permissions";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses, useClasses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { categoryOptions } from "@/services/modules/library/categories/categories-helper";

/** A filter's list whose read failed with nothing to show. */
export interface FailedReference {
  list: "campuses" | "categories" | "classes";
  retry: () => void;
}

/** The campuses, classes and categories the filters pick from, each read only with its own view
 * key and `null` without it: no picker then, and a filter a shared link names still applies.
 * `failed` names the lists that could not be read. */
export function useLibraryReportReferences() {
  const { data: currentUser } = useCurrentUser();
  const canReadCampuses = hasPermission(currentUser, "school.campus.view");
  const canReadClasses = hasPermission(currentUser, "school.class.view");
  const canReadCategories = hasPermission(currentUser, BOOK_KEYS.view);

  const campuses = useCampuses({ enabled: canReadCampuses });
  const classes = useClasses({ enabled: canReadClasses });
  const categories = useBookCategories({ enabled: canReadCategories });
  const options = useMemo(() => categoryOptions(categories.data ?? []), [categories.data]);

  const failed: FailedReference[] = [
    { list: "campuses" as const, query: campuses },
    { list: "categories" as const, query: categories },
    { list: "classes" as const, query: classes },
  ]
    .filter(({ query }) => query.isLoadingError)
    .map(({ list, query }) => ({
      list,
      retry: () => {
        void query.refetch();
      },
    }));

  return {
    failed,
    campuses: canReadCampuses ? (campuses.data ?? []) : null,
    classes: canReadClasses ? (classes.data ?? []) : null,
    categories: canReadCategories ? options : null,
  };
}
