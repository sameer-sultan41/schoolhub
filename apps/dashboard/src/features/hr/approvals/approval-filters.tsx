"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { UrlStaffPicker } from "@/features/hr/shared/url-staff-picker";
import {
  APPROVALS_QUEUE_ALL,
  APPROVALS_QUEUE_APPROVED,
  APPROVALS_QUEUE_MINE,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";

export interface ApprovalFiltersProps {
  queue: string;
  onQueueChange: (queue: string) => void;
  staffId: string;
  /** Set in the approved view, for a viewer who may search staff; absent hides the picker. */
  onStaffChange?: (staffId: string) => void;
}

/** What to show a holder of the wide read: the requests awaiting them, every pending request in
 * their scope (where a stuck step is found), or approved leave, which one staff member narrows. */
export function ApprovalFilters({
  queue,
  onQueueChange,
  staffId,
  onStaffChange,
}: ApprovalFiltersProps) {
  const t = useTranslations("hr");

  return (
    <>
      <Select value={queue} onValueChange={onQueueChange}>
        <SelectTrigger className="w-full sm:w-44" aria-label={t("approvals.queue.label")}>
          <SelectValue placeholder={t("approvals.queue.label")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={APPROVALS_QUEUE_MINE}>{t("approvals.queue.mine")}</SelectItem>
          <SelectItem value={APPROVALS_QUEUE_ALL}>{t("approvals.queue.all")}</SelectItem>
          <SelectItem value={APPROVALS_QUEUE_APPROVED}>{t("approvals.queue.approved")}</SelectItem>
        </SelectContent>
      </Select>
      {onStaffChange && <UrlStaffPicker value={staffId} onChange={onStaffChange} />}
    </>
  );
}
