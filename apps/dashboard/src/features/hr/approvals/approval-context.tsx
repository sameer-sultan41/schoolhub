"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertIcon } from "@schoolhub/ui";
import { TriangleAlert, Users } from "lucide-react";

import { HrAiLabel } from "@/features/hr/shared/hr-ai-label";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type StaffLeaveRequestRecord } from "@/services";
import {
  LEAVE_BALANCE_WIDE_READ_PERMISSION,
  LEAVE_BALANCES_DETAIL_RESOURCE,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import {
  STAFF_LEAVE_DETAIL_RESOURCE,
  STAFF_LEAVE_QUERY_MODULE,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";

/** The balance the request draws on, for a reader of other people's balances. Anyone else is
 * refused another person's balance (a 404), so it is not asked for, and nothing shows. */
function BalanceFacts({ request }: { request: StaffLeaveRequestRecord }) {
  const t = useTranslations("hr");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const balanceId = request.leave_balance_id;
  const canRead = hasPermission(user, LEAVE_BALANCE_WIDE_READ_PERMISSION);

  const balance = useQuery({
    queryKey: queryKeys.detail(
      LEAVE_BALANCES_QUERY_MODULE,
      LEAVE_BALANCES_DETAIL_RESOURCE,
      balanceId ?? "",
    ),
    queryFn: () => Services.leaveBalances.fetchLeaveBalance(balanceId ?? ""),
    enabled: canRead && balanceId !== null,
  });
  if (!balance.data) return null;

  const { available_days, entitled_days, used_days, pending_days } = balance.data;
  const facts = [
    ["available", available_days],
    ["entitled", entitled_days],
    ["used", used_days],
    ["pending", pending_days],
  ] as const;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-foreground">
        {t("approvals.detail.balance.title")}
      </h3>
      <dl className="grid grid-cols-4 gap-x-3">
        {facts.map(([key, value]) => (
          <div key={key} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">
              {t(`approvals.detail.balance.${key}`)}
            </dt>
            <dd className="text-sm font-medium text-foreground">
              {formatLeaveDays(value ?? 0, locale)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The coverage warning the server adds to an approver's read of the request, when it adds one. */
function CoverageNote({ requestId }: { requestId: string }) {
  const t = useTranslations("hr");
  const locale = useLocale();
  const detail = useQuery({
    queryKey: queryKeys.detail(STAFF_LEAVE_QUERY_MODULE, STAFF_LEAVE_DETAIL_RESOURCE, requestId),
    queryFn: () => Services.staffLeaveRequests.fetchStaffLeaveRequest(requestId),
  });
  const risk = detail.data?.coverage_risk;
  if (!risk) return null;

  const values = {
    day: formatDate(risk.day, locale),
    away: risk.away_if_approved,
    total: risk.staff_total,
  };
  return (
    <Alert variant={risk.below_threshold ? "warning" : "info"} appearance="light">
      <AlertIcon>
        {risk.below_threshold ? <TriangleAlert aria-hidden="true" /> : <Users aria-hidden="true" />}
      </AlertIcon>
      <AlertDescription className="flex flex-col items-start gap-1.5">
        <HrAiLabel kind="advisory" />
        {t(
          risk.below_threshold
            ? "approvals.detail.coverage.risk"
            : "approvals.detail.coverage.fine",
          values,
        )}
      </AlertDescription>
    </Alert>
  );
}

/** What an approver weighs beside the request: the balance it draws on and the coverage on its
 * busiest day. Each shows only when the server gives it to this viewer. */
export function ApprovalContext({ request }: { request: StaffLeaveRequestRecord }) {
  return (
    <>
      <CoverageNote requestId={request.id} />
      <BalanceFacts request={request} />
    </>
  );
}
