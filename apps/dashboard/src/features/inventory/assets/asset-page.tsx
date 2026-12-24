"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { ArrowLeft, PackageX } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { HTTP_STATUS_NOT_FOUND } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { ASSETS_RESOURCE } from "@/services/modules/inventory/assets/assets-constant";
import { needsDetails } from "@/services/modules/inventory/assets/assets-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AssetActions } from "./asset-actions";
import { AssetCustodyCard } from "./asset-custody-card";
import { AssetFacts } from "./asset-facts";
import { AssetRepairsCard } from "./asset-repairs-card";
import { AssetStatusBadge } from "./asset-status-badge";

/** One asset: its facts and purchase, who has held it, its repairs, and what can be done with it. */
export function AssetPage({ assetId }: { assetId: string }) {
  const t = useTranslations("inventory.assets");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const query = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, ASSETS_RESOURCE, assetId),
    queryFn: () => Services.assets.fetchAsset(assetId),
  });
  const asset = query.data;

  // Not on a failed refetch: that would close an open form and lose what was typed.
  if (!asset && query.isError) {
    const { error } = query;
    if (error instanceof ApiError && error.status === HTTP_STATUS_NOT_FOUND) {
      return (
        <EmptyState
          icon={PackageX}
          title={t("page.notFound")}
          description={t("page.notFoundDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.INVENTORY_ASSETS}>{t("actions.backToList")}</Link>
            </Button>
          }
        />
      );
    }
    return (
      <LoadErrorCard
        message={resolveErrorMessage(error, tErrors, t("page.loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!asset) {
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
          title={asset.name}
          description={
            <>
              <bdi>{asset.asset_tag}</bdi>
              <AssetStatusBadge status={asset.status} />
            </>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_ASSETS}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          <AssetActions asset={asset} />
        </ToolbarActions>
      </Toolbar>
      <div className="space-y-4">
        {needsDetails(asset) && (
          <Alert variant="warning" appearance="light">
            <AlertDescription>{t("page.serialMissing")}</AlertDescription>
          </Alert>
        )}
        <AssetFacts asset={asset} />
        <AssetCustodyCard assetId={asset.id} />
        {hasPermission(user, "inventory.maintenance.view") && (
          <AssetRepairsCard assetId={asset.id} />
        )}
      </div>
    </>
  );
}
