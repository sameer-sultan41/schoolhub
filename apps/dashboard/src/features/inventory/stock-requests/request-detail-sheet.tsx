"use client";

import { useLocale, useTranslations } from "next-intl";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { Fact } from "@/features/inventory/shared/fact";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/helpers";
import type { StockRequestRecord } from "@/services";
import { RequestLines } from "./request-lines";
import { StockRequestStatusBadge } from "./stock-request-status-badge";

export interface RequestDetailSheetProps {
  request: StockRequestRecord;
  onOpenChange: (open: boolean) => void;
}

/** One request in full. Read-only: the actions are the rows'. Mounted only while open. */
export function RequestDetailSheet({ request, onOpenChange }: RequestDetailSheetProps) {
  const t = useTranslations("inventory.stockRequests");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[440px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {t("detail.title", { name: request.requested_by_staff_name })}
          </ResponsiveSheetTitle>
          <div>
            <StockRequestStatusBadge status={request.status} />
          </div>
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Fact label={t("columns.campus")} value={request.campus_name} />
            <Fact
              label={t("columns.neededBy")}
              value={request.needed_by ? formatDate(request.needed_by, locale) : EMPTY_VALUE}
            />
            <Fact
              label={t("columns.requestedAt")}
              value={formatDateTime(request.created_at, locale)}
            />
            <Fact label={t("form.purpose")} value={request.purpose || EMPTY_VALUE} />
            {request.decision_note && (
              <Fact label={t("detail.decisionNote")} value={request.decision_note} />
            )}
          </dl>
          <RequestLines items={request.items} />
        </ResponsiveSheetBody>
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
