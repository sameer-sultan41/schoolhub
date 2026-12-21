"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { useCursorList } from "@/hooks/use-cursor-list";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type LeaveBalanceRecord } from "@/services";
import {
  LEAVE_BALANCE_ADJUSTMENTS_PAGE_SIZE,
  LEAVE_BALANCE_ADJUSTMENTS_RESOURCE,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";

export interface AdjustmentHistorySheetProps {
  balance: LeaveBalanceRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * One balance's adjustments, newest first: who, by how much, why, and the days before and after,
 * read from the audit log. Cursor-paged with Previous and Next.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function AdjustmentHistorySheet({ balance, onOpenChange }: AdjustmentHistorySheetProps) {
  const t = useTranslations("hr.balances.history");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const list = useCursorList({
    resetKey: balance.id,
    queryKey: (cursor) =>
      queryKeys.list(LEAVE_BALANCES_QUERY_MODULE, LEAVE_BALANCE_ADJUSTMENTS_RESOURCE, {
        id: balance.id,
        cursor,
      }),
    queryFn: (cursor) =>
      Services.leaveBalances.fetchLeaveBalanceAdjustments(balance.id, {
        cursor,
        pageSize: LEAVE_BALANCE_ADJUSTMENTS_PAGE_SIZE,
      }),
  });
  const { query, rows, stack, nextCursor } = list;

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent className="sm:max-w-xl" closeLabel={tCommon("close")}>
        <ResponsiveSheetTitle>
          {t("title", { name: balance.staff_name, type: balance.leave_type_name })}
        </ResponsiveSheetTitle>
        <ResponsiveSheetBody className="space-y-4">
          {query.isError ? (
            <LoadErrorCard message={t("loadError")} onRetry={list.retry} />
          ) : query.isPending ? (
            <div role="status" className="space-y-3">
              <span className="sr-only">{tCommon("loading")}</span>
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            <ol className="space-y-3" aria-label={t("label")}>
              {rows.map((row) => (
                <li key={row.id} className="space-y-1 rounded-md border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      {t("delta", {
                        delta: row.delta ?? EMPTY_VALUE,
                        name: row.actor_name ?? t("unknownActor"),
                      })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(row.created_at, locale)}
                    </span>
                  </div>
                  <p>{row.reason}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("beforeAfter", {
                      before: row.adjustment_days_before ?? EMPTY_VALUE,
                      after: row.adjustment_days_after ?? EMPTY_VALUE,
                    })}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {(stack.hasPrevious || nextCursor) && (
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!stack.hasPrevious}
                onClick={stack.goPrevious}
              >
                {tCommon("previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!nextCursor}
                onClick={() => {
                  if (nextCursor) stack.goNext(nextCursor);
                }}
              >
                {tCommon("next")}
              </Button>
            </div>
          )}
        </ResponsiveSheetBody>
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
