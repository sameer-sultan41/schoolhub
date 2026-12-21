"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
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
 * read from the audit log. Page-numbered (`PageNumberPagination`), with Previous and Next.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function AdjustmentHistorySheet({ balance, onOpenChange }: AdjustmentHistorySheetProps) {
  const t = useTranslations("hr.balances.history");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  // The sheet mounts per balance, so the page starts at 1 for each.
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: queryKeys.list(LEAVE_BALANCES_QUERY_MODULE, LEAVE_BALANCE_ADJUSTMENTS_RESOURCE, {
      id: balance.id,
      page,
    }),
    queryFn: () =>
      Services.leaveBalances.fetchLeaveBalanceAdjustments(balance.id, {
        page,
        pageSize: LEAVE_BALANCE_ADJUSTMENTS_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items ?? [];
  const pageMeta = query.data?.pagination;
  const totalPages = pageMeta && isOffsetPagination(pageMeta) ? pageMeta.total_pages : 1;

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent className="sm:max-w-xl" closeLabel={tCommon("close")}>
        <ResponsiveSheetTitle>
          {t("title", { name: balance.staff_name, type: balance.leave_type_name })}
        </ResponsiveSheetTitle>
        <ResponsiveSheetBody className="space-y-4">
          {query.isError ? (
            <LoadErrorCard
              message={t("loadError")}
              onRetry={() => {
                void query.refetch();
              }}
            />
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
          {totalPages > 1 && (
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  setPage(page - 1);
                }}
              >
                {tCommon("previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => {
                  setPage(page + 1);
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
