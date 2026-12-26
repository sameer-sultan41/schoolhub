"use client";

import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { SUPPLIER_VIEW_KEY } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { isModuleDisabled } from "@/lib/is-module-disabled";
import { hasPermission } from "@/lib/permissions";

/** The workshops a job can name: inventory's active suppliers. Not shown to a viewer who may not
 * read suppliers, nor once the API says the school has inventory off. */
export function useWorkshops() {
  const { data: currentUser } = useCurrentUser();
  const canRead = hasPermission(currentUser, SUPPLIER_VIEW_KEY);
  const query = useAllSuppliers({ enabled: canRead });
  const isOff = isModuleDisabled(query.error);

  return {
    isShown: canRead && !isOff && !query.isPending,
    options: (query.data?.items ?? [])
      .filter((supplier) => supplier.status === "active")
      .map(({ id, name }) => ({ id, name })),
    /** How many suppliers were read, when the school has more than one list can hold. */
    truncatedAt: query.data?.isTruncated ? query.data.items.length : null,
    error: query.error,
  };
}
