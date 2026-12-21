"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";

import { ApprovalSteps } from "@/components/approval-steps";
import { EMPTY_VALUE } from "@/lib/constants";
import type { StaffLeaveApprovalRecord, StaffLeaveStatus } from "@/services";

export interface StaffApprovalChainProps {
  approvals: readonly StaffLeaveApprovalRecord[];
  requestStatus: StaffLeaveStatus;
}

/** A staff request's approval chain, the same in the approver's sheet and the requester's: each
 * step names its kind and, once resolved, the person it is assigned to. */
export function StaffApprovalChain({ approvals, requestStatus }: StaffApprovalChainProps) {
  const t = useTranslations("hr.stepChain");
  const kindLabel = useStaffStepKindLabel();

  return (
    <ApprovalSteps
      steps={approvals}
      requestStatus={requestStatus}
      labels={{
        title: t("title"),
        level: (level) => t("step", { level }),
        notReached: t("notReached"),
        waiting: t("waiting"),
        decidedOn: (date) => t("decidedOn", { date }),
      }}
      subtitle={(step) => {
        const kind = kindLabel(step);
        return step.assignee_name ? t("assignedTo", { kind, name: step.assignee_name }) : kind;
      }}
    />
  );
}

/** A step's kind as a label (`hr.stepChain.kind.*`), or the empty value for a step without one. */
export function useStaffStepKindLabel() {
  const t = useTranslations("hr.stepChain");
  return useCallback(
    (step: Pick<StaffLeaveApprovalRecord, "step_kind">) =>
      step.step_kind ? t(`kind.${step.step_kind}`) : EMPTY_VALUE,
    [t],
  );
}
