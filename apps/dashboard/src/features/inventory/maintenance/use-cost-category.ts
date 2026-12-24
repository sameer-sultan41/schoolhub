"use client";

import { useInventorySettings } from "@/features/inventory/settings/use-inventory-settings";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** Which category a cost is recorded under when none is picked here. */
export function useCostCategory() {
  const { data: user } = useCurrentUser();
  const settings = useInventorySettings({ enabled: hasPermission(user, "inventory.setting.view") });
  const { query } = useExpenseCategories();
  return {
    /** The settings were read and name no default; false while that is not known. */
    hasNoDefault: settings.data !== undefined && !settings.data.default_expense_category_id,
    /** Finance's list is there to pick from. */
    canPick: query.data !== undefined,
  };
}
