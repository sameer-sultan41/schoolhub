"use client";

import { useTranslations } from "next-intl";
import { Card } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { hasPermission } from "@/lib/permissions";
import { todayInZone } from "@/lib/school-day";
import type { CertificateReportKind } from "@/services";
import { CERTIFICATE_REPORT_CONFIG } from "@/services/modules/certificate-reports/certificate-reports-constant";
import { CertificateReport } from "./certificate-report";
import { CertificateReportKindTabs } from "./certificate-report-kind-tabs";
import { ReportLoading } from "./report-loading";

/** `/certificates/reports/<kind>`. A report is asked for only once the viewer is known to hold its
 * key and the school's day is known. */
export function CertificateReportsScreen({ kind }: { kind: CertificateReportKind }) {
  const t = useTranslations("certificates.reports");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user, isError } = useCurrentUser();
  const { timeZone, isLoading } = useSchoolTimeZone();

  function body() {
    if (!user) {
      return <Notice text={tCommon(isError ? "permissionsLoadFailed" : "permissionsLoading")} />;
    }
    if (!hasPermission(user, CERTIFICATE_REPORT_CONFIG[kind].permission)) {
      return <Notice text={tErrors("permission_denied")} />;
    }
    if (isLoading) return <ReportLoading label={t("form.running")} />;
    return <CertificateReport kind={kind} today={todayInZone(timeZone)} />;
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <div className="space-y-4">
        <CertificateReportKindTabs kind={kind} />
        {body()}
      </div>
    </>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <Card>
      <p className="p-6 text-sm text-muted-foreground">{text}</p>
    </Card>
  );
}
