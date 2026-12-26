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

import { DecisionActions } from "@/components/decision-actions-column";
import type { StaffLeaveDecision, StaffLeaveRequestRecord } from "@/services";

/** HR's override on a row: point the step at someone else, decide it as administrator, or take
 * approved leave back. */
export type ApprovalOverride = "reassign" | "admin-approve" | "admin-reject" | "revoke";

interface OverrideItem {
  action: ApprovalOverride;
  labelKey: string;
}

const PENDING_OVERRIDES: readonly OverrideItem[] = [
  { action: "reassign", labelKey: "approvals.actions.reassign" },
  { action: "admin-approve", labelKey: "approvals.actions.approveAsAdmin" },
  { action: "admin-reject", labelKey: "approvals.actions.rejectAsAdmin" },
];
const APPROVED_OVERRIDES: readonly OverrideItem[] = [
  { action: "revoke", labelKey: "approvals.actions.revoke" },
];

export interface ApprovalRowActionsProps {
  request: StaffLeaveRequestRecord;
  /** Approve and Reject: the step waits on the viewer. */
  canDecide: boolean;
  /** HR's menu on a pending request: the viewer holds `hr.leave-request.manage`. */
  canOverride: boolean;
  /** HR's menu on an approved request, under the same key. */
  canRevoke: boolean;
  onDecide: (request: StaffLeaveRequestRecord, action: StaffLeaveDecision) => void;
  onOverride: (request: StaffLeaveRequestRecord, action: ApprovalOverride) => void;
}

/** A queue row's actions: Approve and Reject, then HR's override menu. */
export function ApprovalRowActions({
  request,
  canDecide,
  canOverride,
  canRevoke,
  onDecide,
  onOverride,
}: ApprovalRowActionsProps) {
  const t = useTranslations("hr");
  const name = { name: request.staff_name };
  const overrides = canRevoke ? APPROVED_OVERRIDES : PENDING_OVERRIDES;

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
      {(canOverride || canRevoke) && (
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
            {overrides.map(({ action, labelKey }) => (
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
