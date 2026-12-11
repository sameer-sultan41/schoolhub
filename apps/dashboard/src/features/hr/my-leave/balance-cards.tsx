"use client";

import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { CalendarRange } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate, todayIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type LeaveBalanceRecord } from "@/services";
import {
  LEAVE_BALANCES_LIST_RESOURCE,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";
import { currentYearBalances } from "@/services/modules/leave-balances/leave-balances-helper";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";

/** How many placeholder cards show while the balances load. */
const SKELETON_CARDS = 3;

function BalanceCard({ balance }: { balance: LeaveBalanceRecord }) {
  const t = useTranslations("hr.myLeave.balances");
  const locale = useLocale();
  const days = (value: number | string | undefined) => formatLeaveDays(value ?? 0, locale);
  // Entitlement already includes HR's adjustments; the carry from last year sits beside it.
  const total = Number(balance.entitled_days) + Number(balance.carried_forward_days ?? 0);

  return (
    <li>
      <Card className="h-full">
        <CardContent className="flex flex-col gap-1 p-5">
          <span className="text-sm font-medium text-foreground">{balance.leave_type_name}</span>
          <span className="font-heading text-3xl font-semibold text-foreground">
            {days(balance.available_days)}
          </span>
          <span className="text-xs text-muted-foreground">{t("available")}</span>
          <span className="text-xs text-muted-foreground">
            {t("breakdown", {
              used: days(balance.used_days),
              pending: days(balance.pending_days),
              total: days(total),
            })}
          </span>
        </CardContent>
      </Card>
    </li>
  );
}

/**
 * The viewer's balances for the leave year that holds today, one card per leave type: the days
 * still available, and the used, held and entitled days behind that figure. The server serves
 * only the viewer's own unless they hold `hr.leave-balance.update`.
 */
export function BalanceCards() {
  const t = useTranslations("hr.myLeave.balances");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const headingId = useId();
  const query = useQuery({
    queryKey: queryKeys.list(LEAVE_BALANCES_QUERY_MODULE, LEAVE_BALANCES_LIST_RESOURCE),
    // HR may read everyone's balances; these cards are the caller's own.
    queryFn: () => Services.leaveBalances.fetchLeaveBalances({ mine: true }),
    select: (rows) => currentYearBalances(rows, todayIsoDate()),
  });

  if (query.isError) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const year = query.data?.[0];
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold text-foreground">
          {t("title")}
        </h2>
        {year && (
          <span className="text-xs text-muted-foreground">
            {t("year", {
              from: formatDate(year.period_start, locale),
              to: formatDate(year.period_end, locale),
            })}
          </span>
        )}
      </div>
      {query.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: SKELETON_CARDS }, (_, index) => (
            <Skeleton key={index} className="h-28 w-full" />
          ))}
        </div>
      ) : query.data.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {query.data.map((balance) => (
            <BalanceCard key={balance.id} balance={balance} />
          ))}
        </ul>
      )}
    </section>
  );
}
