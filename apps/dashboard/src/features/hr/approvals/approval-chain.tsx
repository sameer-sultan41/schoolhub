"use client";

import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";
import { Minus } from "lucide-react";

import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { StaffLeaveApprovalRecord, StaffLeaveStatus } from "@/services";
import { STAFF_LEAVE_STATUS_PENDING } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";

export interface ApprovalChainProps {
  approvals: readonly StaffLeaveApprovalRecord[];
  /** The request's own status: a step still pending on a decided request was never reached. */
  requestStatus: StaffLeaveStatus;
}

/** One step: its kind, who it is assigned to, its decision (or "Not reached"), who decided, the
 * note. */
function ApprovalChainStep({
  step,
  requestStatus,
}: {
  step: StaffLeaveApprovalRecord;
  requestStatus: StaffLeaveStatus;
}) {
  const t = useTranslations("hr");
  const locale = useLocale();
  const notReached = step.decision === "pending" && requestStatus !== STAFF_LEAVE_STATUS_PENDING;

  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">
          {t("approvals.detail.chain.step", { level: step.level })}
          {step.step_kind && (
            <span className="ms-2 text-xs font-normal text-muted-foreground">
              {t(`approvals.detail.chain.kind.${step.step_kind}`)}
            </span>
          )}
        </span>
        {notReached ? (
          <Badge variant="secondary" appearance="light">
            <Minus aria-hidden="true" />
            {t("approvals.detail.chain.notReached")}
          </Badge>
        ) : (
          <RequestStatusBadge status={step.decision} />
        )}
      </div>
      {step.assignee_name && !step.decided_at && (
        <span className="text-xs text-muted-foreground">
          {t("approvals.detail.chain.assignedTo", { name: step.assignee_name })}
        </span>
      )}
      {step.decided_at && (
        <span className="text-sm text-foreground">
          {t("approvals.detail.chain.decidedBy", {
            name: step.approver_name ?? EMPTY_VALUE,
            date: formatDate(step.decided_at, locale),
          })}
        </span>
      )}
      {!step.decided_at && !notReached && step.decision === "pending" && (
        <span className="text-sm text-muted-foreground">{t("approvals.detail.chain.waiting")}</span>
      )}
      {step.note && (
        <span className="text-sm whitespace-pre-wrap text-foreground">{step.note}</span>
      )}
    </li>
  );
}

/** The approval chain, one step per level, in level order. */
export function ApprovalChain({ approvals, requestStatus }: ApprovalChainProps) {
  const t = useTranslations("hr");
  const steps = [...approvals].sort((a, b) => a.level - b.level);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-foreground">{t("approvals.detail.chain.title")}</h3>
      <ol className="flex flex-col gap-2">
        {steps.map((step) => (
          <ApprovalChainStep key={step.id} step={step} requestStatus={requestStatus} />
        ))}
      </ol>
    </section>
  );
}
