"use client";

import { useMemo, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { CERTIFICATE_VIEW } from "@/features/certificates/registry/registry-permissions";
import {
  StaffDetailTabsProvider,
  type StaffDetailExtraTab,
} from "@/features/staff/staff-detail-tabs";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { SubjectCertificates } from "./subject-certificates";

/** Adds the Certificates tab to the staff detail sheet for a viewer who may read certificates. */
export function StaffCertificatesExtension({ children }: { children: ReactNode }) {
  const t = useTranslations("certificates.profile");
  const { data: currentUser } = useCurrentUser();
  const canView = hasPermission(currentUser, CERTIFICATE_VIEW);

  const tabs = useMemo<StaffDetailExtraTab[]>(
    () =>
      canView
        ? [
            {
              id: "certificates",
              label: t("tab"),
              render: (staffId) => <SubjectCertificates holder={{ staffId }} />,
            },
          ]
        : [],
    [canView, t],
  );

  return <StaffDetailTabsProvider tabs={tabs}>{children}</StaffDetailTabsProvider>;
}
