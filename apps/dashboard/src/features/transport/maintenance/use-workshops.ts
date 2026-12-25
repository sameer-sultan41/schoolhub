"use client";

import { useQuery } from "@tanstack/react-query";

import { SUPPLIER_VIEW_KEY } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { isModuleDisabled } from "@/lib/is-module-disabled";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  ACTIVE_SUPPLIERS_RESOURCE,
  SUPPLIERS_QUERY_MODULE,
} from "@/services/modules/suppliers/suppliers-constant";
import { supplierToOption } from "@/services/modules/suppliers/suppliers-helper";

/** The workshops a job can name: inventory's active suppliers. Not shown to a viewer who may not
 * read suppliers, nor once the API says the school has inventory off. */
export function useWorkshops() {
  const { data: currentUser } = useCurrentUser();
  const canRead = hasPermission(currentUser, SUPPLIER_VIEW_KEY);
  const query = useQuery({
    queryKey: queryKeys.list(SUPPLIERS_QUERY_MODULE, ACTIVE_SUPPLIERS_RESOURCE),
    queryFn: () => Services.suppliers.fetchActiveSuppliers(),
    select: (suppliers) => suppliers.map(supplierToOption),
    enabled: canRead,
  });
  const isOff = isModuleDisabled(query.error);

  return {
    isShown: canRead && !isOff && !query.isPending,
    options: query.data ?? [],
    error: query.error,
  };
}
