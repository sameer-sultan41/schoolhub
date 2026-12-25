"use client";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { EXPENSES_QUERY_MODULE } from "@/services/modules/expenses/expenses-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** For a write that may record an expense: the inventory's reads and finance's expense list. */
export function useInvalidateMaintenance() {
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const invalidateExpenses = useInvalidateModule(EXPENSES_QUERY_MODULE);
  return () => {
    invalidateInventory();
    invalidateExpenses();
  };
}
