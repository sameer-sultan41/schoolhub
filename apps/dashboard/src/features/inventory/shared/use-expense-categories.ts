"use client";

import { useExpenseCategoryOptions } from "@/features/fees/shared/use-fee-options";
import { isModuleDisabled } from "@/features/hr/shared/is-module-disabled";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** Finance's expense categories, which need `fees.expense.view` and the finance module. */
export function useExpenseCategories() {
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "fees.expense.view");
  const query = useExpenseCategoryOptions({ enabled: canRead });
  return {
    query,
    /** The viewer is known and lacks the key. */
    isRefused: user !== undefined && !canRead,
    isFinanceOff: isModuleDisabled(query.error),
  };
}
