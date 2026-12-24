"use client";

import { useTranslations } from "next-intl";

import { ApprovalSteps } from "@/components/approval-steps";
import type { LeaveApprovalRecord, LeaveStatus } from "@/services";
import { stepPermissionLabelKey } from "@/services/modules/leave-requests/leave-requests-helper";

export interface LeaveChainProps {
  approvals: readonly LeaveApprovalRecord[];
  /** The request's own status: a step still pending on a decided request was never reached. */
  requestStatus: LeaveStatus;
}

/** A student request's approval chain: each step names the key it needs. */
export function LeaveChain({ approvals, requestStatus }: LeaveChainProps) {
  const t = useTranslations("attendance.leave.detail.chain");

  return (
    <ApprovalSteps
      steps={approvals}
      requestStatus={requestStatus}
      labels={{
        title: t("title"),
        level: (level) => t("level", { level }),
        notReached: t("notReached"),
        waiting: t("waiting"),
        decidedOn: (date) => t("decidedOn", { date }),
      }}
      subtitle={(step) => {
        // A known key reads as its label; an unknown one shows raw rather than nothing.
        const labelKey = stepPermissionLabelKey(step.required_permission);
        const key = labelKey ? t(`permission.${labelKey}`) : step.required_permission;
        return t("requires", { key });
      }}
    />
  );
}
