"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Badge, Button, Skeleton } from "@schoolhub/ui";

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
  ANNOUNCEMENT_STATUS_BADGE,
  ANNOUNCEMENT_STATUS_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { DetailFact } from "@/features/communication/detail-fact";
import { EMPTY_VALUE } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type AnnouncementRecord } from "@/services";
import {
  ANNOUNCEMENT_DETAIL_RESOURCE,
  ANNOUNCEMENTS_QUERY_MODULE,
} from "@/services/modules/announcements/announcements-constant";

import {
  ANNOUNCEMENT_ACTION_VARIANT,
  announcementActions,
  type AnnouncementAction,
  type AnnouncementRowPermissions,
} from "./announcement-columns";
import { useCampusName } from "./use-campus-name";

export interface AnnouncementDetailSheetProps {
  /** The announcement to show (`?id=`), `""` for none. */
  announcementId: string;
  onClose: () => void;
  permissions: AnnouncementRowPermissions;
  onAction: (action: AnnouncementAction, record: AnnouncementRecord) => void;
}

/**
 * One announcement in full, fetched by id so a shared link (`?id=`) opens it. The body is plain
 * text (D9). Its footer offers the same actions as its row, under the same rules.
 */
export function AnnouncementDetailSheet({
  announcementId,
  onClose,
  permissions,
  onAction,
}: AnnouncementDetailSheetProps) {
  const t = useTranslations("communication.announcements");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const describeAudience = useDescribeAudience();
  const campusName = useCampusName();

  const query = useQuery({
    queryKey: queryKeys.detail(
      ANNOUNCEMENTS_QUERY_MODULE,
      ANNOUNCEMENT_DETAIL_RESOURCE,
      announcementId,
    ),
    queryFn: () => Services.announcements.fetchAnnouncement(announcementId),
    enabled: announcementId !== "",
  });
  const record = query.data;
  const actions = record ? announcementActions(record, permissions) : [];
  const date = (value: string | null | undefined) =>
    value ? formatDate(value, locale) : EMPTY_VALUE;

  return (
    <ResponsiveSheet
      open={announcementId !== ""}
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
            {record ? record.title : t("detail.title")}
          </ResponsiveSheetTitle>
          {record && (
            <div className="flex flex-wrap items-center gap-2">
              <CommunicationStatusBadge
                status={record.status}
                labels={ANNOUNCEMENT_STATUS_LABEL_KEY}
                variants={ANNOUNCEMENT_STATUS_BADGE}
              />
              {record.is_emergency && (
                <Badge variant="destructive" appearance="light">
                  {t("emergency")}
                </Badge>
              )}
            </div>
          )}
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
          {query.isPending && <Skeleton className="h-32 w-full" />}
          {query.isError && (
            <LoadErrorCard
              message={resolveErrorMessage(query.error, tErrors, t("detail.loadError"))}
              onRetry={() => {
                void query.refetch();
              }}
            />
          )}
          {record && (
            <>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
                <DetailFact label={t("columns.audience")}>{describeAudience(record)}</DetailFact>
                <DetailFact label={t("columns.campus")}>{campusName(record.campus_id)}</DetailFact>
                <DetailFact label={t("columns.createdAt")}>{date(record.created_at)}</DetailFact>
                <DetailFact label={t("columns.publishedAt")}>
                  {date(record.published_at)}
                </DetailFact>
                <DetailFact label={t("detail.expiresAt")}>{date(record.expires_at)}</DetailFact>
                <DetailFact label={t("detail.onWebsite")}>
                  {record.show_on_website ? t("detail.yes") : t("detail.no")}
                </DetailFact>
              </dl>
              <p className="text-sm whitespace-pre-wrap text-foreground">{record.body}</p>
            </>
          )}
        </ResponsiveSheetBody>
        {record && actions.length > 0 && (
          <ResponsiveSheetFooter className="flex flex-wrap gap-2 border-t border-border px-6 py-4">
            {actions.map((action) => (
              <Button
                key={action}
                variant={ANNOUNCEMENT_ACTION_VARIANT[action]}
                onClick={() => {
                  onAction(action, record);
                }}
              >
                {t(`actions.${action}`)}
              </Button>
            ))}
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
