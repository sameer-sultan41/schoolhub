"use client";

import { useTranslations } from "next-intl";

import { ApprovalSteps } from "@/components/approval-steps";
import type { CertificateApprovalStep, CertificateDocumentStatus, LeaveStatus } from "@/services";

/** A document's status as the shared chain reads it: only a pending one is still waiting. */
const CHAIN_STATUS: Record<CertificateDocumentStatus, LeaveStatus> = {
  draft: "pending",
  pending_approval: "pending",
  approved: "approved",
  issued: "approved",
  rejected: "rejected",
  cancelled: "cancelled",
};

/** A step the document's end closed reads as not reached, without the date and the note, in
 * English, that the server wrote on it. */
function asShown(step: CertificateApprovalStep): CertificateApprovalStep {
  return step.is_closed ? { ...step, decision: "pending", decided_at: null, note: "" } : step;
}

export interface DocumentChainProps {
  steps: readonly CertificateApprovalStep[];
  status: CertificateDocumentStatus;
}

/** How far a document's approval has come: each step, whom it waits for and what was decided. */
export function DocumentChain({ steps, status }: DocumentChainProps) {
  const t = useTranslations("hr.stepChain");

  return (
    <ApprovalSteps
      steps={steps.map(asShown)}
      requestStatus={CHAIN_STATUS[status]}
      labels={{
        title: t("title"),
        level: (level) => t("step", { level }),
        notReached: t("notReached"),
        waiting: t("waiting"),
        decidedOn: (date) => t("decidedOn", { date }),
      }}
      subtitle={(step) => {
        const kind = t(`kind.${step.step_kind}`);
        return step.assignee_name ? t("assignedTo", { kind, name: step.assignee_name }) : kind;
      }}
    />
  );
}
