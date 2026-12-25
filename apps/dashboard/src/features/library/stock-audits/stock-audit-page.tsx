"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { ClipboardCheck } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type StockAuditRecord } from "@/services";
import { STOCK_AUDITS_RESOURCE } from "@/services/modules/library/stock-audits/stock-audits-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { AuditSummaryCard } from "./audit-summary-card";
import { CloseAuditCard } from "./close-audit-card";
import { DifferencesPanel } from "./differences-panel";
import { ScanPanel } from "./scan-panel";
import { StockAuditStatusBadge } from "./stock-audit-status-badge";
import { useAuditDifferences } from "./use-audit-differences";
import { useCodeField } from "./use-code-field";
import { useMissingMarks } from "./use-missing-marks";
import { useScanCopies } from "./use-scan-copies";
import { useStockAuditPermissions } from "./use-stock-audit-permissions";

/** One stock audit, always as the server has it, so an open one resumes where it was left. An open
 * audit is scanned and closed here; a closed one is read-only. */
export function StockAuditPage({ auditId }: { auditId: string }) {
  const t = useTranslations("library.stockAudits");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");

  const query = useQuery({
    queryKey: queryKeys.detail(LIBRARY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
    queryFn: () => Services.stockAudits.fetchAudit(auditId),
    staleTime: 0,
  });
  const { data: audit, error, isPending } = query;

  if (audit) return <AuditDetail audit={audit} />;
  if (isPending) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error instanceof ApiError && error.isNotFound) {
    return (
      <EmptyState
        icon={ClipboardCheck}
        title={t("detail.notFoundTitle")}
        description={t("detail.notFoundDescription")}
        action={<BackToAudits />}
      />
    );
  }
  return (
    <LoadErrorCard
      message={resolveErrorMessage(error, tErrors, t("detail.loadError"))}
      onRetry={() => {
        void query.refetch();
      }}
    />
  );
}

function BackToAudits() {
  const t = useTranslations("library.stockAudits");
  return (
    <Button variant="outline" asChild>
      <Link href={Paths.LIBRARY_STOCK_AUDITS}>{t("actions.backToList")}</Link>
    </Button>
  );
}

function AuditDetail({ audit }: { audit: StockAuditRecord }) {
  const t = useTranslations("library.stockAudits");
  const locale = useLocale();
  const { canUpdate } = useStockAuditPermissions();
  const differences = useAuditDifferences(audit.id);
  const missingMarks = useMissingMarks();
  const codeField = useCodeField();
  const scans = useScanCopies({
    auditId: audit.id,
    onScanned: (copyId) => {
      missingMarks.clearMarks([copyId]);
    },
    onRefused: codeField.returnCode,
  });

  const isOpen = audit.status === "open";
  const canWork = isOpen && canUpdate;
  const started = formatDateTime(audit.started_at, locale);
  const dates = audit.closed_at
    ? t("detail.closed", { started, closed: formatDateTime(audit.closed_at, locale) })
    : t("detail.started", { started });

  return (
    <div className="space-y-5">
      <Toolbar>
        <div className="flex flex-col items-start gap-2">
          <ToolbarHeading
            title={t("detail.title", {
              campus: audit.campus_name ?? t("wholeSchool"),
              category: audit.book_category_name ?? t("everyCategory"),
            })}
            description={dates}
          />
          <StockAuditStatusBadge status={audit.status} />
        </div>
        <ToolbarActions>
          <BackToAudits />
        </ToolbarActions>
      </Toolbar>
      {!isOpen && <AuditSummaryCard summary={audit.summary} />}
      {canWork && <ScanPanel scans={scans} codeField={codeField} />}
      <DifferencesPanel
        differences={differences}
        marks={canWork ? missingMarks : undefined}
        onMarked={codeField.focusField}
      />
      {canWork && (
        <CloseAuditCard
          auditId={audit.id}
          missingMarks={missingMarks}
          waitingCount={scans.waitingCount}
          unrecordedCount={scans.unrecorded.length}
          focusCodeField={codeField.focusField}
        />
      )}
    </div>
  );
}
