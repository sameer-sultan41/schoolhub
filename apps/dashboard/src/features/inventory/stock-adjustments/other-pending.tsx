"use client";

import { useTranslations } from "next-intl";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button, Skeleton } from "@schoolhub/ui";

import { resolveErrorMessage } from "@/lib/error-message";
import type { StockAdjustmentRecord } from "@/services";
import { SignedQuantity } from "@/features/inventory/shared/signed-quantity";

export interface OtherPendingProps {
  others: readonly StockAdjustmentRecord[] | undefined;
  /** More are waiting than were read, so the balance after all of them is not known. */
  isTruncated: boolean;
  query: Pick<UseQueryResult, "isError" | "error" | "refetch">;
}

/** The item's other adjustments that wait for a decision, or why they are not shown. */
export function OtherPending({ others, isTruncated, query }: OtherPendingProps) {
  const t = useTranslations("inventory.stockAdjustments.review");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");

  function body() {
    if (others) {
      if (others.length === 0) {
        return <p className="text-sm text-muted-foreground">{t("noOthers")}</p>;
      }
      return (
        <>
          <ul className="space-y-1">
            {others.map((other) => (
              <li key={other.id} className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 break-words text-foreground">{other.reason}</span>
                <SignedQuantity value={other.quantity_delta} unit={other.unit} />
              </li>
            ))}
          </ul>
          {isTruncated && <p className="text-sm text-muted-foreground">{t("othersTruncated")}</p>}
        </>
      );
    }
    if (query.isError) {
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {resolveErrorMessage(query.error, tErrors, t("othersLoadError"))}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void query.refetch();
            }}
          >
            {tCommon("retry")}
          </Button>
        </div>
      );
    }
    return (
      <div role="status">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">{t("others")}</h3>
      {body()}
    </section>
  );
}
