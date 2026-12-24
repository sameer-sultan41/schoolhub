"use client";

import type { ReactNode } from "react";
import { useLocale } from "next-intl";
import { Badge } from "@schoolhub/ui";
import { Minus } from "lucide-react";

import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { LeaveApprovalRecord, LeaveStatus } from "@/services";
import { isStepNotReached } from "@/services/modules/leave-requests/leave-requests-helper";

/** The fields every leave chain's step shares, a student's or a staff member's. */
export type ApprovalStepFields = Pick<
  LeaveApprovalRecord,
  "id" | "level" | "decision" | "decided_at" | "approver_name" | "note"
>;

export interface ApprovalStepsLabels {
  title: string;
  level: (level: number) => string;
  notReached: string;
  waiting: string;
  decidedOn: (date: string) => string;
}

export interface ApprovalStepsProps<S extends ApprovalStepFields> {
  steps: readonly S[];
  /** The request's own status: a step still pending on a decided request was never reached. */
  requestStatus: LeaveStatus;
  labels: ApprovalStepsLabels;
  /** The line under the level: who or what the step needs. */
  subtitle: (step: S) => ReactNode;
}

/**
 * A leave request's approval chain, one step per level, in level order: the decision (or "Not
 * reached" for a step a rejection or cancellation cut off), who decided and when, and the note.
 */
export function ApprovalSteps<S extends ApprovalStepFields>({
  steps,
  requestStatus,
  labels,
  subtitle,
}: ApprovalStepsProps<S>) {
  const locale = useLocale();
  const ordered = [...steps].sort((a, b) => a.level - b.level);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-foreground">{labels.title}</h3>
      <ol className="flex flex-col gap-2">
        {ordered.map((step) => {
          const notReached = isStepNotReached(step, requestStatus);
          return (
            <li
              key={step.id}
              className="flex flex-col gap-1.5 rounded-md border border-border px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">
                  {labels.level(step.level)}
                </span>
                {notReached ? (
                  // Neutral, not the warning "Pending": no one waits on a step never reached.
                  <Badge variant="secondary" appearance="light">
                    <Minus aria-hidden="true" />
                    {labels.notReached}
                  </Badge>
                ) : (
                  <RequestStatusBadge status={step.decision} />
                )}
              </div>
              <span className="text-xs text-muted-foreground">{subtitle(step)}</span>
              {step.decided_at && (
                <span className="text-sm text-foreground">
                  {step.approver_name ?? EMPTY_VALUE}
                  <span className="block text-xs text-muted-foreground">
                    {labels.decidedOn(formatDate(step.decided_at, locale))}
                  </span>
                </span>
              )}
              {/* A skipped step is undecided but waits on no one. */}
              {!step.decided_at && !notReached && step.decision === "pending" && (
                <span className="text-sm text-muted-foreground">{labels.waiting}</span>
              )}
              {step.note && (
                <span className="text-sm whitespace-pre-wrap text-foreground">{step.note}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
