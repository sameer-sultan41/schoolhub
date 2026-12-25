"use client";

import { useMemo } from "react";

import { BOOK_KEYS } from "@/features/library/library-permissions";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses, useClasses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { categoryOptions } from "@/services/modules/library/categories/categories-helper";

/** The campuses, classes and categories the filters pick from, each read only with its own view
 * key and `null` without it: no picker then, and a filter a shared link names still applies. */
export function useLibraryReportReferences() {
  const { data: currentUser } = useCurrentUser();
  const canReadCampuses = hasPermission(currentUser, "school.campus.view");
  const canReadClasses = hasPermission(currentUser, "school.class.view");
  const canReadCategories = hasPermission(currentUser, BOOK_KEYS.view);

  const campuses = useCampuses({ enabled: canReadCampuses });
  const classes = useClasses({ enabled: canReadClasses });
  const categories = useBookCategories({ enabled: canReadCategories });
  const options = useMemo(() => categoryOptions(categories.data ?? []), [categories.data]);

  return {
    campuses: canReadCampuses ? (campuses.data ?? []) : null,
    classes: canReadClasses ? (classes.data ?? []) : null,
    categories: canReadCategories ? options : null,
  };
}
