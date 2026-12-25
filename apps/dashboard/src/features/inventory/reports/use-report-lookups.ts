"use client";

import { useMemo } from "react";

import { useAssetCategories } from "@/features/inventory/categories/use-asset-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { parentOptions } from "@/services/modules/inventory/asset-categories/asset-categories-helper";

/** The lists the report filters pick from, each read only with its own view key (L55), and
 * categories only for the report that takes one. */
export function useReportLookups({ withCategories }: { withCategories: boolean }) {
  const { data: user } = useCurrentUser();
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const canReadCategories = hasPermission(user, "inventory.asset-category.view");
  const campuses = useCampuses({ enabled: canReadCampuses });
  const categories = useAssetCategories({ enabled: withCategories && canReadCategories });
  const categoryOptions = useMemo(
    () => parentOptions(categories.data?.items ?? []),
    [categories.data],
  );

  return {
    campus: { canRead: canReadCampuses, query: campuses, options: campuses.data ?? [] },
    category: {
      canRead: canReadCategories,
      query: categories,
      options: categoryOptions,
      /** The school has more than the options hold. */
      isTruncated: categories.data?.isTruncated ?? false,
    },
  };
}
