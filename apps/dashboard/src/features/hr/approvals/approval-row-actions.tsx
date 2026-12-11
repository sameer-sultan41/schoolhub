"use client";

import { useTranslations } from "next-intl";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@schoolhub/ui";
import { ShieldEllipsis } from "lucide-react";

import { DecisionActions } from "@/features/attendance/decision-actions-column";
import type { StaffLeaveDecision, StaffLeaveRequestRecord } from "@/services";

/** HR's override on a row: point the step at someone else, or decide it as administrator. */
export type ApprovalOverride = "reassign" | "admin-approve" | "admin-reject";

const OVERRIDES: readonly { action: ApprovalOverride; labelKey: string }[] = [
  { action: "reassign", labelKey: "approvals.actions.reassign" },
  { action: "admin-approve", labelKey: "approvals.actions.approveAsAdmin" },
  { action: "admin-reject", labelKey: "approvals.actions.rejectAsAdmin" },
];

export interface ApprovalRowActionsProps {
  request: StaffLeaveRequestRecord;
  /** Approve and Reject: the step waits on the viewer. */
  canDecide: boolean;
  /** HR's menu: the viewer holds `hr.leave-request.manage`. */
  canOverride: boolean;
  onDecide: (request: StaffLeaveRequestRecord, action: StaffLeaveDecision) => void;
  onOverride: (request: StaffLeaveRequestRecord, action: ApprovalOverride) => void;
}

/** A queue row's actions: Approve and Reject, then HR's override menu. */
export function ApprovalRowActions({
  request,
  canDecide,
  canOverride,
  onDecide,
  onOverride,
}: ApprovalRowActionsProps) {
  const t = useTranslations("hr");
  const name = { name: request.staff_name };

  return (
    <div className="flex items-center gap-1">
      {canDecide && (
        <DecisionActions
          record={request}
          approveLabel={t("approvals.actions.approveRow", name)}
          rejectLabel={t("approvals.actions.rejectRow", name)}
          onDecide={onDecide}
        />
      )}
      {canOverride && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="secondary"
              appearance="light"
              mode="icon"
              shape="circle"
              size="sm"
              aria-label={t("approvals.actions.moreRow", name)}
            >
              <ShieldEllipsis className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {OVERRIDES.map(({ action, labelKey }) => (
              <DropdownMenuItem
                key={action}
                onSelect={() => {
                  onOverride(request, action);
                }}
              >
                {t(labelKey)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
