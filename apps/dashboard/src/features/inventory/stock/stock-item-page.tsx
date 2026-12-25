"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertContent, Button, EmptyState, Skeleton } from "@schoolhub/ui";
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
import { STOCK_ITEMS_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { StockItemActions } from "./stock-item-actions";
import { LowStockBadge, StockItemStatusBadge } from "./stock-item-badges";
import { StockItemFacts } from "./stock-item-facts";
import { StockLedgerCard } from "./stock-ledger-card";
import { StockPurchasesCard } from "./stock-purchases-card";

/** One stock item: its balance and facts, its ledger, what was bought, and what can be done. */
export function StockItemPage({ itemId }: { itemId: string }) {
  const t = useTranslations("inventory.stock");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const query = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_ITEMS_RESOURCE, itemId),
    queryFn: () => Services.stockItems.fetchStockItem(itemId),
  });
  const item = query.data;

  // Not on a failed refetch: that would close an open form and lose what was typed.
  if (!item && query.isError) {
    const { error } = query;
    if (error instanceof ApiError && error.status === HTTP_STATUS_NOT_FOUND) {
      return (
        <EmptyState
          icon={PackageX}
          title={t("page.notFound")}
          description={t("page.notFoundDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.INVENTORY_STOCK}>{t("actions.backToList")}</Link>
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
  if (!item) {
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
          title={item.name}
          description={
            <div className="flex flex-wrap items-center gap-2">
              {item.sku && <bdi className="break-all">{item.sku}</bdi>}
              <StockItemStatusBadge item={item} />
              <LowStockBadge item={item} />
            </div>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_STOCK}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          <StockItemActions item={item} />
        </ToolbarActions>
      </Toolbar>
      <div className="space-y-4">
        {query.isError && (
          <Alert variant="warning" appearance="light">
            <AlertContent>
              <p>{t("page.notRefreshed")}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void query.refetch();
                }}
              >
                {tCommon("retry")}
              </Button>
            </AlertContent>
          </Alert>
        )}
        <StockItemFacts item={item} />
        {hasPermission(user, "inventory.stock-movement.view") && (
          <StockLedgerCard itemId={item.id} />
        )}
        <StockPurchasesCard itemId={item.id} />
      </div>
    </>
  );
}
