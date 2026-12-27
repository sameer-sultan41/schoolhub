"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import type { StaffDetailExtraTab } from "@/features/staff/staff-detail-tabs";
import { useCurrentUser } from "@/hooks/use-current-user";
import { staffRecordAccess } from "@/services/modules/staff-records/staff-records-helper";
import { StaffDocumentsTab } from "./staff-documents-tab";
import { StaffQualificationsTab } from "./staff-qualifications-tab";

/** The Documents and Qualifications tabs this viewer gets on a staff member's sheet: their own
 * records, or a colleague's when they manage them. `accountId` is unknown until the record loads. */
export function useStaffRecordTabs(accountId: string | null | undefined): StaffDetailExtraTab[] {
  const t = useTranslations("staff.tabs");
  const { data: currentUser } = useCurrentUser();

  return useMemo(() => {
    const { documents, qualifications } = staffRecordAccess(currentUser, accountId);
    return [
      ...(documents.canView
        ? [
            {
              id: "documents",
              label: t("documents"),
              render: (staffId: string) => (
                <StaffDocumentsTab staffId={staffId} access={documents} />
              ),
            },
          ]
        : []),
      ...(qualifications.canView
        ? [
            {
              id: "qualifications",
              label: t("qualifications"),
              render: (staffId: string) => (
                <StaffQualificationsTab staffId={staffId} access={qualifications} />
              ),
            },
          ]
        : []),
    ];
  }, [currentUser, accountId, t]);
}
