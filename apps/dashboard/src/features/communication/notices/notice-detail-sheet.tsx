"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetFooter,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { LoadErrorCard } from "@/components/load-error-card";
import { useDescribeAudience } from "@/features/communication/audience/audience-summary";
import {
  NOTICE_STATUS_BADGE,
  NOTICE_STATUS_LABEL_KEY,
  NOTICE_TYPE_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { DetailFact } from "@/features/communication/detail-fact";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type NoticeRecord } from "@/services";
import {
  NOTICES_QUERY_MODULE,
  NOTICES_STAFF_RESOURCE,
} from "@/services/modules/notices/notices-constant";
import { isStaffNotice } from "@/services/modules/notices/notices-helper";

import { NoticeLifecycleActions, type NoticeAction } from "./notice-lifecycle-actions";

export interface NoticeDetailSheetProps {
  /** The notice to show (`?id=`), `""` for none. */
  noticeId: string;
  onClose: () => void;
  onAction: (action: NoticeAction, notice: NoticeRecord) => void;
}

/**
 * One notice in full, fetched by id so a shared link (`?id=`) opens it, with its lifecycle in
 * the footer. Only the staff shape renders: a portal-shaped answer shows the load error, never
 * as staff data. The body is plain text (D9).
 */
export function NoticeDetailSheet({ noticeId, onClose, onAction }: NoticeDetailSheetProps) {
  const t = useTranslations("communication");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const describeAudience = useDescribeAudience();

  const query = useQuery({
    queryKey: queryKeys.detail(NOTICES_QUERY_MODULE, NOTICES_STAFF_RESOURCE, noticeId),
    queryFn: () => Services.notices.fetchNotice(noticeId),
    enabled: noticeId !== "",
  });
  const notice = query.data && isStaffNotice(query.data) ? query.data : undefined;
  const failed = query.isError || (query.data !== undefined && notice === undefined);
  const date = (value: string | null | undefined) =>
    value ? formatDate(value, locale) : EMPTY_VALUE;

  return (
    <ResponsiveSheet
      open={noticeId !== ""}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[480px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {notice ? notice.title : t("notices.detail.title")}
          </ResponsiveSheetTitle>
          {notice && (
            <div className="flex flex-wrap items-center gap-2">
              <CommunicationStatusBadge
                status={notice.status}
                labels={NOTICE_STATUS_LABEL_KEY}
                variants={NOTICE_STATUS_BADGE}
              />
              {notice.notice_no && (
                <span className="font-mono text-sm text-muted-foreground">{notice.notice_no}</span>
              )}
            </div>
          )}
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
          {query.isPending && <Skeleton className="h-32 w-full" />}
          {failed && (
            <LoadErrorCard
              message={resolveErrorMessage(query.error, tErrors, t("notices.detail.loadError"))}
              onRetry={() => {
                void query.refetch();
              }}
            />
          )}
          {notice && (
            <>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
                <DetailFact label={t("notices.columns.type")}>
                  {enumLabel(t, NOTICE_TYPE_LABEL_KEY, notice.notice_type ?? "general")}
                </DetailFact>
                <DetailFact label={t("notices.detail.audience")}>
                  {describeAudience(notice)}
                </DetailFact>
                <DetailFact label={t("notices.columns.acknowledgment")}>
                  {notice.requires_acknowledgment
                    ? t("notices.ack.required")
                    : t("notices.ack.notRequired")}
                </DetailFact>
                <DetailFact label={t("notices.detail.validUntil")}>
                  {date(notice.valid_until)}
                </DetailFact>
                <DetailFact label={t("notices.columns.createdAt")}>
                  {date(notice.created_at)}
                </DetailFact>
                <DetailFact label={t("notices.columns.publishedAt")}>
                  {date(notice.published_at)}
                </DetailFact>
              </dl>
              <p className="text-sm whitespace-pre-wrap text-foreground">{notice.body}</p>
            </>
          )}
        </ResponsiveSheetBody>
        {notice && (
          <ResponsiveSheetFooter className="border-t border-border px-6 py-4">
            <NoticeLifecycleActions notice={notice} onAction={onAction} />
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
