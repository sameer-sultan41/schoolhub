"use client";

import { useMemo } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useAssetCategories } from "@/features/inventory/categories/use-asset-categories";
import type { LookupOption } from "@/features/inventory/shared/stored-option";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { parentOptions } from "@/services/modules/inventory/asset-categories/asset-categories-helper";

/** One reference list: whether the viewer may read it, its query, and its options once read. */
export interface AssetLookup {
  canRead: boolean;
  query: Pick<UseQueryResult, "data" | "isError" | "error" | "refetch" | "isPending">;
  options: readonly LookupOption[];
  /** The school has more than the options hold. */
  isTruncated: boolean;
  /** The record's name; "Unavailable" when the viewer cannot look it up. */
  nameOf: (id: string | null | undefined) => string;
}

const NO_OPTIONS: readonly LookupOption[] = [];

/** `options` must be stable between renders, or `nameOf` is rebuilt on each one. */
function useLookup(
  canRead: boolean,
  query: AssetLookup["query"],
  options: readonly LookupOption[],
  isTruncated = false,
): AssetLookup {
  const t = useTranslations("inventory.assets");
  const isLoading = canRead && query.isPending;
  const nameOf = useMemo(() => {
    const names = new Map(options.map((option) => [option.id, option.name]));
    return (id: string | null | undefined) => {
      if (!id) return EMPTY_VALUE;
      return names.get(id) ?? (isLoading ? EMPTY_VALUE : t("unavailable"));
    };
  }, [options, isLoading, t]);
  return { canRead, query, options, isTruncated, nameOf };
}

export function useCategoryLookup(): AssetLookup {
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "inventory.asset-category.view");
  const query = useAssetCategories({ enabled: canRead });
  const options = useMemo(() => parentOptions(query.data?.items ?? []), [query.data]);
  return useLookup(canRead, query, options, query.data?.isTruncated);
}

export function useCampusLookup(): AssetLookup {
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "school.campus.view");
  const query = useCampuses({ enabled: canRead });
  return useLookup(canRead, query, query.data ?? NO_OPTIONS);
}

function useSupplierLookup(): AssetLookup {
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "inventory.supplier.view");
  const query = useAllSuppliers({ enabled: canRead });
  return useLookup(canRead, query, query.data?.items ?? NO_OPTIONS, query.data?.isTruncated);
}

/** The lists an asset names records from: categories, campuses and suppliers. */
export function useAssetLookups() {
  return {
    categories: useCategoryLookup(),
    campuses: useCampusLookup(),
    suppliers: useSupplierLookup(),
  };
}
