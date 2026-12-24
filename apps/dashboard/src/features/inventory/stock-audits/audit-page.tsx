"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { ClipboardX } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { HTTP_STATUS_NOT_FOUND } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { STOCK_AUDITS_RESOURCE } from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AuditSheet } from "./audit-sheet";
import { countSheetKey } from "./use-count-sheet";

/** One stock count: the reads behind its sheet, and what shows until both are there. */
export function AuditPage({ auditId }: { auditId: string }) {
  const t = useTranslations("inventory.stockAudits");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const audit = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
    queryFn: () => Services.stockAudits.fetchAudit(auditId),
  });
  const lines = useQuery({
    queryKey: countSheetKey(auditId),
    queryFn: () => Services.stockAudits.fetchAuditItems(auditId),
  });

  // Once shown, the sheet stays through a failed refetch: it holds counts not saved yet.
  if (audit.data && lines.data) return <AuditSheet audit={audit.data} lines={lines.data} />;

  const error = audit.error ?? lines.error;
  if (error instanceof ApiError && error.status === HTTP_STATUS_NOT_FOUND) {
    return (
      <EmptyState
        icon={ClipboardX}
        title={t("page.notFound")}
        description={t("page.notFoundDescription")}
        action={
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_STOCK_AUDITS}>{t("actions.backToList")}</Link>
          </Button>
        }
      />
    );
  }
  if (error) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(error, tErrors, t("page.loadError"))}
        onRetry={() => {
          if (audit.isError) void audit.refetch();
          if (lines.isError) void lines.refetch();
        }}
      />
    );
  }
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{tCommon("loading")}</span>
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
