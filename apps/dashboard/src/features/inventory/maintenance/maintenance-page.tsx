"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { ArrowLeft, Wrench } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { ASSET_MAINTENANCE_RESOURCE } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { MaintenanceActions } from "./maintenance-actions";
import { MaintenanceFacts } from "./maintenance-facts";
import { MaintenanceStatusBadge } from "./maintenance-status-badge";

/** One maintenance record: the work, its cost, and what can be done with it. */
export function MaintenancePage({ recordId }: { recordId: string }) {
  const t = useTranslations("inventory.maintenance");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const query = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, ASSET_MAINTENANCE_RESOURCE, recordId),
    queryFn: () => Services.assetMaintenance.fetchMaintenance(recordId),
  });
  const record = query.data;

  // Not on a failed refetch: that would close an open form and lose what was typed.
  if (!record && query.isError) {
    if (query.error instanceof ApiError && query.error.isNotFound) {
      return (
        <EmptyState
          icon={Wrench}
          title={t("page.notFound")}
          description={t("page.notFoundDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.INVENTORY_MAINTENANCE}>{t("actions.backToList")}</Link>
            </Button>
          }
        />
      );
    }
    return (
      <LoadErrorCard
        message={resolveErrorMessage(query.error, tErrors, t("page.loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!record) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={record.asset_name}
          description={
            <>
              <bdi>
                {hasPermission(user, "inventory.asset.view") ? (
                  <Link
                    href={Paths.INVENTORY_ASSET(record.asset_id)}
                    className="font-medium text-primary hover:underline"
                  >
                    {record.asset_tag}
                  </Link>
                ) : (
                  record.asset_tag
                )}
              </bdi>
              <MaintenanceStatusBadge status={record.status} />
            </>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_MAINTENANCE}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          <MaintenanceActions record={record} />
        </ToolbarActions>
      </Toolbar>
      <MaintenanceFacts record={record} />
    </>
  );
}
