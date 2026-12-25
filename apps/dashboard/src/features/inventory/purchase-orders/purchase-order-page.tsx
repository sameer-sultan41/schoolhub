"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { ArrowLeft, PackageX } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { HTTP_STATUS_NOT_FOUND } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { PURCHASE_ORDERS_RESOURCE } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  isOrderActionAllowed,
  isOrderPlaced,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { OrderActions } from "./order-actions";
import { OrderFacts } from "./order-facts";
import { OrderInvoicesCard } from "./order-invoices-card";
import { OrderMatchCard } from "./order-match-card";
import { OrderNotices } from "./order-notices";
import { OrderReceiptsCard } from "./order-receipts-card";
import { OrderStatusBadge } from "./order-status-badge";

/** One purchase order: what it asks for, what arrived, what was billed, and its next step. */
export function PurchaseOrderPage({ orderId }: { orderId: string }) {
  const t = useTranslations("inventory.purchaseOrders");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const query = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, PURCHASE_ORDERS_RESOURCE, orderId),
    queryFn: () => Services.purchaseOrders.fetchPurchaseOrder(orderId),
  });
  const order = query.data;

  // Not on a failed refetch: that would close an open form and lose what was typed.
  if (!order && query.isError) {
    const { error } = query;
    if (error instanceof ApiError && error.status === HTTP_STATUS_NOT_FOUND) {
      return (
        <EmptyState
          icon={PackageX}
          title={t("page.notFound")}
          description={t("page.notFoundDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.INVENTORY_PURCHASE_ORDERS}>{t("actions.backToList")}</Link>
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
  if (!order) {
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
          title={order.po_no}
          description={
            <>
              <span>{order.supplier_name}</span>
              <OrderStatusBadge status={order.status} />
            </>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_PURCHASE_ORDERS}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          <OrderActions order={order} />
        </ToolbarActions>
      </Toolbar>
      <div className="space-y-4">
        {query.isError && (
          <Alert variant="warning" appearance="light">
            <AlertDescription className="flex flex-wrap items-center gap-3">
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
            </AlertDescription>
          </Alert>
        )}
        <OrderNotices order={order} />
        <OrderFacts order={order} />
        {isOrderPlaced(order.status) && (
          <>
            <OrderMatchCard orderId={order.id} />
            <OrderReceiptsCard orderId={order.id} />
          </>
        )}
        {isOrderActionAllowed("bill", order.status) && <OrderInvoicesCard order={order} />}
      </div>
    </>
  );
}
