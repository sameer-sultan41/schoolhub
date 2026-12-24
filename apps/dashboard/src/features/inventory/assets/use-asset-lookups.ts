"use client";

import { useMemo } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useAssetCategories } from "@/features/inventory/categories/use-asset-categories";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { parentOptions } from "@/services/modules/inventory/asset-categories/asset-categories-helper";

export interface LookupOption {
  id: string;
  name: string;
}

/** One reference list: whether the viewer may read it, its query, and its options once read. */
export interface AssetLookup {
  canRead: boolean;
  query: Pick<UseQueryResult, "data" | "isError" | "error" | "refetch" | "isPending">;
  options: readonly LookupOption[];
  /** The record's name; "Unavailable" when the viewer cannot look it up. */
  nameOf: (id: string | null | undefined) => string;
}

/** `options` with `id` in them, so a select never shows its stored value as blank. */
export function withStoredOption(
  options: readonly LookupOption[],
  id: string,
  fallbackName: string,
): readonly LookupOption[] {
  if (id === "" || options.some((option) => option.id === id)) return options;
  return [...options, { id, name: fallbackName }];
}

const NO_OPTIONS: readonly LookupOption[] = [];

/** `options` must be stable between renders: `nameOf` is a dependency of the table's columns. */
function useLookup(
  canRead: boolean,
  query: AssetLookup["query"],
  options: readonly LookupOption[],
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
  return { canRead, query, options, nameOf };
}

/** The lists an asset names records from: categories, campuses and suppliers. */
export function useAssetLookups() {
  const { data: user } = useCurrentUser();
  const canReadCategories = hasPermission(user, "inventory.asset-category.view");
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const canReadSuppliers = hasPermission(user, "inventory.supplier.view");
  const categories = useAssetCategories({ enabled: canReadCategories });
  const campuses = useCampuses({ enabled: canReadCampuses });
  const suppliers = useAllSuppliers({ enabled: canReadSuppliers });
  const categoryOptions = useMemo(
    () => parentOptions(categories.data?.items ?? []),
    [categories.data],
  );

  return {
    categories: useLookup(canReadCategories, categories, categoryOptions),
    campuses: useLookup(canReadCampuses, campuses, campuses.data ?? NO_OPTIONS),
    suppliers: useLookup(canReadSuppliers, suppliers, suppliers.data?.items ?? NO_OPTIONS),
  };
}
