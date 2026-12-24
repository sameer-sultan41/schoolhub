"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { SUPPLIERS_RESOURCE } from "@/services/modules/inventory/suppliers/suppliers-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Every supplier, active or not, for a picker or a filter. */
export function useAllSuppliers({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, SUPPLIERS_RESOURCE, { all: true }),
    queryFn: () => Services.suppliers.fetchAllSuppliers(),
    enabled,
  });
}
