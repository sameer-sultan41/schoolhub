"use client";

import { STOCK_AUDIT_KEYS } from "@/features/library/library-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** What the viewer may do with stock audits. Changing one needs its own key and the read key: the
 * screen reads the audit to change it. */
export function useStockAuditPermissions() {
  const { data: currentUser } = useCurrentUser();
  const canRead = hasPermission(currentUser, STOCK_AUDIT_KEYS.view);
  return { canUpdate: canRead && hasPermission(currentUser, STOCK_AUDIT_KEYS.update) };
}
