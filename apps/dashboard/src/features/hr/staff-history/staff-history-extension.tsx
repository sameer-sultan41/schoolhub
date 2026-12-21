"use client";

import { useMemo, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import {
  StaffDetailTabsProvider,
  type StaffDetailExtraTab,
} from "@/features/staff/staff-detail-tabs";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { StaffHistoryTimeline } from "./staff-history-timeline";

/** The history endpoint needs both keys (`hr-leave.md` §16). */
const HISTORY_PERMISSIONS = ["hr.staff-history.view", "staff.staff.view"] as const;

/**
 * Adds HR's History tab to the staff detail sheet for a viewer who may read it. The staff route
 * wraps its table in this, so the staff feature imports nothing from HR.
 */
export function StaffHistoryExtension({ children }: { children: ReactNode }) {
  const t = useTranslations("hr.staffHistory");
  const { data: currentUser } = useCurrentUser();
  const canView = HISTORY_PERMISSIONS.every((key) => hasPermission(currentUser, key));

  const tabs = useMemo<StaffDetailExtraTab[]>(
    () =>
      canView
        ? [
            {
              id: "history",
              label: t("tab"),
              render: (staffId) => <StaffHistoryTimeline staffId={staffId} />,
            },
          ]
        : [],
    [canView, t],
  );

  return <StaffDetailTabsProvider tabs={tabs}>{children}</StaffDetailTabsProvider>;
}
