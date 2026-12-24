"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { StaffApprovalChain } from "@/features/hr/staff-approval-chain";
import { EMPTY_VALUE } from "@/lib/constants";
import type { StaffLeaveRequestRecord } from "@/services";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import { ApprovalContext } from "./approval-context";

export interface ApprovalDetailSheetProps {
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

/**
 * A staff leave request in full: who, when and why, the coverage warning and the balance it
 * draws on when the server gives them to this viewer, and the approval chain. Read-only: the
 * decisions are the queue's row actions.
 */
export function ApprovalDetailSheet({ request, onOpenChange }: ApprovalDetailSheetProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const leaveDates = useLeaveDates();

  return (
    <ResponsiveSheet open={request !== null} onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[440px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {request ? t("approvals.detail.title", { name: request.staff_name }) : ""}
          </ResponsiveSheetTitle>
          {request && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">
                {t("approvals.detail.employeeNumber", { number: request.employee_number })}
              </span>
              <RequestStatusBadge status={request.status} />
            </div>
          )}
        </div>
        {request && (
          <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
              <Fact label={t("approvals.detail.fields.type")}>{request.leave_type_name}</Fact>
              <Fact label={t("approvals.detail.fields.dates")}>{leaveDates(request)}</Fact>
              <Fact label={t("approvals.detail.fields.days")}>
                {formatLeaveDays(request.days_count, locale)}
              </Fact>
              <Fact label={t("approvals.detail.fields.submittedBy")}>
                {request.submitted_by_name ?? EMPTY_VALUE}
              </Fact>
            </dl>
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                {t("approvals.detail.reason")}
              </h3>
              <p className="text-sm whitespace-pre-wrap text-foreground">{request.reason}</p>
            </section>
            <ApprovalContext request={request} />
            <StaffApprovalChain approvals={request.approvals} requestStatus={request.status} />
          </ResponsiveSheetBody>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
