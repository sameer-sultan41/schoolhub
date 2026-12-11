"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import {
  APPROVALS_QUEUE_ALL,
  APPROVALS_QUEUE_MINE,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";

export interface ApprovalFiltersProps {
  queue: string;
  onQueueChange: (queue: string) => void;
}

/** Which queue to show: the requests awaiting the viewer, or (a holder of the wide read) every
 * pending request in their scope, where a stuck step is found. */
export function ApprovalFilters({ queue, onQueueChange }: ApprovalFiltersProps) {
  const t = useTranslations("hr");

  return (
    <Select value={queue} onValueChange={onQueueChange}>
      <SelectTrigger className="w-full sm:w-44" aria-label={t("approvals.queue.label")}>
        <SelectValue placeholder={t("approvals.queue.label")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={APPROVALS_QUEUE_MINE}>{t("approvals.queue.mine")}</SelectItem>
        <SelectItem value={APPROVALS_QUEUE_ALL}>{t("approvals.queue.all")}</SelectItem>
      </SelectContent>
    </Select>
  );
}
