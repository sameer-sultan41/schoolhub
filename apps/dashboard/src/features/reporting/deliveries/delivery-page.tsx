"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Card, CardContent } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { DetailFact } from "@/components/detail-fact";
import { Paths } from "@/config/paths";
import { REPORT_EXPORT_KEY } from "@/features/reporting/reporting-permissions";
import { reportConfigPath } from "@/features/reporting/run/report-url";
import { isReportRefusal, ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { downloadFile, formatDate, formatDateTime } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportDeliveryRecord } from "@/services";
import { DELIVERIES_RESOURCE } from "@/services/modules/reporting/deliveries/deliveries-constant";
import { refusedFileState } from "@/services/modules/reporting/deliveries/deliveries-helper";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";

/** `/reports/deliveries/{id}`: the page a scheduled report's notice opens, for its recipient. */
export function DeliveryPage({ deliveryId }: { deliveryId: string }) {
  const t = useTranslations("reporting.deliveries");
  const tReporting = useTranslations("reporting");
  const query = useQuery({
    queryKey: queryKeys.detail(SAVED_REPORTING_QUERY_MODULE, DELIVERIES_RESOURCE, deliveryId),
    queryFn: () => Services.reportDeliveries.fetchDelivery(deliveryId),
  });
  const delivery = isReportRefusal(query.error) ? undefined : query.data;

  function content() {
    if (query.isPending) return <ReportLoading label={t("loading")} />;
    if (delivery === undefined) {
      return (
        <ReportLoadError
          error={query.error}
          fallback={t("loadError")}
          onRetry={() => {
            void query.refetch();
          }}
          notFound={{
            title: t("notFoundTitle"),
            description: t("notFoundDescription"),
            href: Paths.REPORTS,
            linkLabel: tReporting("nav.catalog"),
          }}
        />
      );
    }
    return <DeliveryCard delivery={delivery} />;
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={<bdi className="wrap-anywhere">{delivery?.report_name ?? t("title")}</bdi>}
          description={delivery && t("summary")}
        />
      </Toolbar>
      {content()}
    </>
  );
}

function DeliveryCard({ delivery }: { delivery: ReportDeliveryRecord }) {
  const t = useTranslations("reporting.deliveries");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const labels = useReportLabels();
  const { data: user } = useCurrentUser();
  const { timeZone, isLoading: isZoneLoading } = useSchoolTimeZone();
  const invalidate = useInvalidateModule(SAVED_REPORTING_QUERY_MODULE);
  const { status, file, delivered_at: deliveredAt } = delivery;
  const isReady = status === "delivered" && file === "ready";
  const canExport = hasPermission(user, REPORT_EXPORT_KEY);

  const download = useConfirmAction({
    mutationFn: () => Services.reportDeliveries.fetchDeliveryDownloadUrl(delivery.id),
    networkMode: "always",
    onSuccess: (url) => {
      downloadFile(url);
    },
    // The file may have gone since the page was read; it then says so itself.
    onError: invalidate,
    fallbackMessage: t("downloadFailed"),
    describeError: (error) => {
      const refused = refusedFileState(error);
      return refused === null ? undefined : t(`file.${refused}`);
    },
  });

  function explanation() {
    if (status !== "delivered") return t(`notSent.${status}`);
    // Only for a delivery read before the export key was taken away: from then on the API answers
    // `access_changed`.
    return t(isReady && !canExport ? "noExport" : `file.${file}`);
  }

  function deliveredTime() {
    if (deliveredAt === null) return t("notDelivered");
    return isZoneLoading ? tCommon("loading") : formatDateTime(deliveredAt, locale, timeZone);
  }

  return (
    <Card>
      <CardContent className="space-y-5">
        <dl className="grid gap-4 sm:grid-cols-3">
          <DetailFact label={t("report")}>{labels.titleOf(delivery.report_key)}</DetailFact>
          <DetailFact label={t("date")}>{formatDate(delivery.local_date, locale)}</DetailFact>
          <DetailFact label={t("delivered")}>{deliveredTime()}</DetailFact>
        </dl>
        <p className="text-sm">{explanation()}</p>
        {isReady && download.error !== null && (
          <Alert variant="destructive" appearance="light">
            <AlertDescription>{download.error}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2.5">
          {isReady && canExport && (
            <Button
              isLoading={download.isPending}
              loadingLabel={t("downloading")}
              onClick={download.confirm}
            >
              {t("download")}
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link href={reportConfigPath(delivery.report_key, delivery.config)}>{t("open")}</Link>
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t("openHint")}</p>
      </CardContent>
    </Card>
  );
}
