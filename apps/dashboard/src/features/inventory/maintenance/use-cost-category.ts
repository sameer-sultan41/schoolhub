"use client";

import { useInventorySettings } from "@/features/inventory/settings/use-inventory-settings";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** The settings' default category: there is one, there is none, or it could not be read. */
export type DefaultCategory = "default" | "none" | "unknown";

/** Which category a cost is recorded under when none is picked here. */
export function useCostCategory() {
  const { data: user } = useCurrentUser();
  const settings = useInventorySettings({ enabled: hasPermission(user, "inventory.setting.view") });
  const { query } = useExpenseCategories();
  let defaultCategory: DefaultCategory = "unknown";
  if (settings.data) {
    defaultCategory = settings.data.default_expense_category_id ? "default" : "none";
  }
  return {
    defaultCategory,
    /** Finance's list is there to pick from. */
    canPick: query.data !== undefined,
  };
}
