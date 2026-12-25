"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { isOffsetPagination } from "@schoolhub/types";
import { Alert, AlertDescription, Button, Skeleton } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { ADJUSTMENT_KIND_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { Fact } from "@/features/inventory/shared/fact";
import { CampusName } from "@/features/inventory/shared/lookup-names";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { formatDateTime } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockAdjustmentRecord } from "@/services";
import {
  PENDING_ADJUSTMENTS_MAX,
  STOCK_ADJUSTMENTS_RESOURCE,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments-constant";
import {
  isDecidableBy,
  resultingBalances,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { toHundredths } from "@/services/shared/quantity";
import { AdjustmentStatusBadge } from "./adjustment-status-badge";
import { OtherPending } from "./other-pending";
import { SignedQuantity } from "@/features/inventory/shared/signed-quantity";

export interface ReviewAdjustmentDialogProps {
  adjustment: StockAdjustmentRecord;
  onOpenChange: (open: boolean) => void;
  onReject: () => void;
}

/**
 * One adjustment with what a decision rests on: the balance it would leave, and the item's other
 * pending ones. Approve and Reject show only to an approver who did not ask for it. Mounted only
 * while open.
 */
export function ReviewAdjustmentDialog({
  adjustment,
  onOpenChange,
  onReject,
}: ReviewAdjustmentDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const quantity = useQuantity();
  const { data: user } = useCurrentUser();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const isPendingStatus = adjustment.status === "pending";
  const canApprove = hasPermission(user, "inventory.stock-adjustment.approve");
  const canDecide = canApprove && isDecidableBy(adjustment, user?.id);

  const params = {
    page: 1,
    pageSize: PENDING_ADJUSTMENTS_MAX,
    stockItemId: adjustment.stock_item_id,
    status: "pending" as const,
  };
  const pending = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_ADJUSTMENTS_RESOURCE, params),
    queryFn: () => Services.stockAdjustments.fetchAdjustmentPage(params),
    enabled: isPendingStatus,
    // The balance is what the decision rests on, so it is read again on every open.
    staleTime: 0,
  });
  const others = pending.data?.items.filter((other) => other.id !== adjustment.id);
  const pagination = pending.data?.pagination;
  const isTruncated =
    pagination !== undefined && isOffsetPagination(pagination) && pagination.total_pages > 1;
  // Only this open's own read says what is in stock now: the list's row may be old. Every row is of
  // the same item, so each carries its balance.
  const isChecking = !pending.isFetchedAfterMount;
  const inStock = isChecking || pending.isError ? undefined : pending.data?.items[0];
  const balances =
    inStock &&
    resultingBalances({ ...adjustment, current_quantity: inStock.current_quantity }, others ?? []);
  const isShort = balances !== undefined && (toHundredths(balances.after) ?? 0) < 0;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.stockAdjustments.approveAdjustment(adjustment.id),
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("stockAdjustments.review.approved"));
    },
    close: () => {
      onOpenChange(false);
    },
    // The write may be stored although its answer was lost.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveDialog open onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>
            {t("stockAdjustments.review.title", { name: adjustment.stock_item_name })}
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <AdjustmentStatusBadge status={adjustment.status} />
          {error && <Alert variant="destructive">{error}</Alert>}
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Fact
              label={t("stockAdjustments.columns.campus")}
              value={<CampusName id={adjustment.campus_id} />}
            />
            <Fact
              label={t("stockAdjustments.columns.kind")}
              value={enumLabel(t, ADJUSTMENT_KIND_LABEL_KEY, adjustment.kind)}
            />
            <Fact
              label={t("stockAdjustments.columns.change")}
              value={<SignedQuantity value={adjustment.quantity_delta} unit={adjustment.unit} />}
            />
            <Fact
              label={t("stockAdjustments.columns.requestedAt")}
              value={formatDateTime(adjustment.created_at, locale)}
            />
            <Fact label={t("stockAdjustments.columns.reason")} value={adjustment.reason} />
            {isPendingStatus && balances === undefined && (
              <Fact
                label={t("stockAdjustments.review.current")}
                value={
                  isChecking ? (
                    <Skeleton className="h-5 w-24" />
                  ) : (
                    t("stockAdjustments.review.currentUnknown")
                  )
                }
              />
            )}
            {isPendingStatus && balances !== undefined && (
              <>
                <Fact
                  label={t("stockAdjustments.review.current")}
                  value={quantity(balances.current, adjustment.unit)}
                />
                <Fact
                  label={t("stockAdjustments.review.after")}
                  value={quantity(balances.after, adjustment.unit)}
                />
                {others !== undefined && others.length > 0 && !isTruncated && (
                  <Fact
                    label={t("stockAdjustments.review.afterAll")}
                    value={quantity(balances.afterAll, adjustment.unit)}
                  />
                )}
              </>
            )}
            {adjustment.decision_note && (
              <Fact label={t("stockAdjustments.review.note")} value={adjustment.decision_note} />
            )}
          </dl>
          {isPendingStatus && isShort && (
            <Alert variant="warning" appearance="light">
              <AlertDescription>{t("stockAdjustments.review.short")}</AlertDescription>
            </Alert>
          )}
          {isPendingStatus && (
            <OtherPending others={others} isTruncated={isTruncated} query={pending} />
          )}
          {isPendingStatus && canApprove && !canDecide && (
            <p className="text-sm text-muted-foreground">{t("stockAdjustments.review.own")}</p>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {tCommon("close")}
          </Button>
          {canDecide && (
            <>
              <Button
                variant="destructive"
                appearance="light"
                disabled={isPending}
                onClick={onReject}
              >
                {t("stockAdjustments.review.reject")}
              </Button>
              <Button isLoading={isPending} loadingLabel={tCommon("saving")} onClick={confirm}>
                {t("stockAdjustments.review.approve")}
              </Button>
            </>
          )}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
