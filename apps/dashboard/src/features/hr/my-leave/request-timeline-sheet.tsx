"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";
import { Minus } from "lucide-react";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { LeaveAttachment } from "@/features/attendance/leave/leave-attachment";
import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import {
  Services,
  type StaffLeaveApprovalRecord,
  type StaffLeaveRequestRecord,
  type StaffLeaveStatus,
} from "@/services";
import {
  formatLeaveDays,
  isStepNotReached,
} from "@/services/modules/leave-requests/leave-requests-helper";

export interface RequestTimelineSheetProps {
  /** The request to show; `null` closes the sheet. */
  request: StaffLeaveRequestRecord | null;
  onOpenChange: (open: boolean) => void;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-foreground">{children}</dd>
    </div>
  );
}

/** One step: who it is for (the manager, a role, any approver), its decision, who decided, when,
 * and the note. A step a rejection or cancellation cut off says "Not reached". */
function TimelineStep({
  step,
  requestStatus,
}: {
  step: StaffLeaveApprovalRecord;
  requestStatus: StaffLeaveStatus;
}) {
  const t = useTranslations("hr.myLeave.timeline");
  const locale = useLocale();
  const notReached = isStepNotReached(step, requestStatus);
  const kind = step.step_kind ? t(`kind.${step.step_kind}`) : EMPTY_VALUE;

  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">
          {t("step", { level: step.level })}
        </span>
        {notReached ? (
          <Badge variant="secondary" appearance="light">
            <Minus aria-hidden="true" />
            {t("notReached")}
          </Badge>
        ) : (
          <RequestStatusBadge status={step.decision} />
        )}
      </div>
      <span className="text-xs text-muted-foreground">
        {step.assignee_name ? t("assignedTo", { kind, name: step.assignee_name }) : kind}
      </span>
      {step.decided_at && (
        <span className="text-sm text-foreground">
          {step.approver_name ?? EMPTY_VALUE}
          <span className="block text-xs text-muted-foreground">
            {t("decidedOn", { date: formatDate(step.decided_at, locale) })}
          </span>
        </span>
      )}
      {!step.decided_at && !notReached && step.decision === "pending" && (
        <span className="text-sm text-muted-foreground">{t("waiting")}</span>
      )}
      {step.note && (
        <span className="text-sm whitespace-pre-wrap text-foreground">{step.note}</span>
      )}
    </li>
  );
}

/**
 * One of the viewer's requests in full: dates, days, reason, the approval timeline (each step in
 * order) and the document. Read-only; the record is the list's own, so no further request is
 * made until the document is downloaded.
 */
export function RequestTimelineSheet({ request, onOpenChange }: RequestTimelineSheetProps) {
  const t = useTranslations("hr.myLeave.timeline");
  const tAttendance = useTranslations("attendance.leave");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const leaveDates = useLeaveDates();
  const steps = request ? [...request.approvals].sort((a, b) => a.level - b.level) : [];

  return (
    <ResponsiveSheet open={request !== null} onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[440px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {request ? t("title", { type: request.leave_type_name }) : ""}
          </ResponsiveSheetTitle>
          {request && (
            <div>
              <RequestStatusBadge status={request.status} />
            </div>
          )}
        </div>
        {request && (
          <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
              <Fact label={t("dates")}>{leaveDates(request)}</Fact>
              <Fact label={t("dayPart")}>{tAttendance(`dayPart.${request.day_part}`)}</Fact>
              <Fact label={t("days")}>{formatLeaveDays(request.days_count, locale)}</Fact>
              <Fact label={t("submittedBy")}>{request.submitted_by_name ?? EMPTY_VALUE}</Fact>
            </dl>
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">{t("reason")}</h3>
              <p className="text-sm whitespace-pre-wrap text-foreground">{request.reason}</p>
            </section>
            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-foreground">{t("heading")}</h3>
              <ol className="flex flex-col gap-2">
                {steps.map((step) => (
                  <TimelineStep key={step.id} step={step} requestStatus={request.status} />
                ))}
              </ol>
            </section>
            <LeaveAttachment
              fetchUrl={() => Services.staffLeaveRequests.fetchStaffLeaveAttachmentUrl(request.id)}
              hasAttachment={Boolean(request.attachment_file_id)}
            />
          </ResponsiveSheetBody>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
