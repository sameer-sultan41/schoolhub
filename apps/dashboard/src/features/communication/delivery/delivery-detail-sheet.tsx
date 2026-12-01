"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import {
  DELIVERY_STATUS_BADGE,
  DELIVERY_STATUS_LABEL_KEY,
  NOTIFICATION_CHANNEL_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { DetailFact } from "@/features/communication/detail-fact";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  DELIVERY_LOG_DETAIL_RESOURCE,
  DELIVERY_LOGS_QUERY_MODULE,
} from "@/services/modules/delivery-logs/delivery-logs-constant";

export interface DeliveryDetailSheetProps {
  /** The delivery to show (`?id=`), `""` for none. */
  deliveryId: string;
  onClose: () => void;
  /** Narrows the list to every delivery of one notification (its other channels). */
  onShowNotification: (notificationId: string) => void;
}

/**
 * One delivery in full, read by id (`retrieve`): the rendered subject and body the list leaves
 * out, the provider's id and the error, for triage. The address is as stored, masked when
 * written.
 */
export function DeliveryDetailSheet({
  deliveryId,
  onClose,
  onShowNotification,
}: DeliveryDetailSheetProps) {
  const t = useTranslations("communication.delivery");
  const tCommunication = useTranslations("communication");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();

  const query = useQuery({
    queryKey: queryKeys.detail(
      DELIVERY_LOGS_QUERY_MODULE,
      DELIVERY_LOG_DETAIL_RESOURCE,
      deliveryId,
    ),
    queryFn: () => Services.deliveryLogs.fetchDeliveryLog(deliveryId),
    enabled: deliveryId !== "",
  });
  const record = query.data;
  const when = (value: string | null | undefined) =>
    value ? formatDateTime(value, locale) : EMPTY_VALUE;

  return (
    <ResponsiveSheet
      open={deliveryId !== ""}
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
            {t("detail.title")}
          </ResponsiveSheetTitle>
          {record && (
            <CommunicationStatusBadge
              status={record.status}
              labels={DELIVERY_STATUS_LABEL_KEY}
              variants={DELIVERY_STATUS_BADGE}
            />
          )}
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
          {query.isPending && deliveryId !== "" && <Skeleton className="h-32 w-full" />}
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
                <DetailFact label={t("columns.channel")}>
                  {enumLabel(tCommunication, NOTIFICATION_CHANNEL_LABEL_KEY, record.channel)}
                </DetailFact>
                <DetailFact label={t("columns.recipient")}>
                  <span dir="ltr">{record.recipient_address || EMPTY_VALUE}</span>
                </DetailFact>
                <DetailFact label={t("columns.template")}>
                  <code dir="ltr" className="text-xs">
                    {record.template_code ?? EMPTY_VALUE}
                  </code>
                </DetailFact>
                <DetailFact label={t("detail.provider")}>
                  {record.provider ?? EMPTY_VALUE}
                </DetailFact>
                <DetailFact label={t("detail.providerMessageId")}>
                  <span dir="ltr" className="break-all">
                    {record.provider_message_id ?? EMPTY_VALUE}
                  </span>
                </DetailFact>
                <DetailFact label={t("columns.attempts")}>
                  {record.attempts.toLocaleString(locale)}
                </DetailFact>
                <DetailFact label={t("columns.createdAt")}>{when(record.created_at)}</DetailFact>
                <DetailFact label={t("columns.lastAttempt")}>
                  {when(record.last_attempt_at)}
                </DetailFact>
                <DetailFact label={t("detail.deliveredAt")}>{when(record.delivered_at)}</DetailFact>
              </dl>
              {record.error_message && (
                <section className="flex flex-col gap-1">
                  <h3 className="text-xs text-muted-foreground">{t("detail.error")}</h3>
                  <p className="text-sm whitespace-pre-wrap text-foreground">
                    {record.error_message}
                  </p>
                </section>
              )}
              <section className="flex flex-col gap-1">
                <h3 className="text-xs text-muted-foreground">{t("detail.message")}</h3>
                {record.subject && (
                  <p className="text-sm font-semibold text-foreground">{record.subject}</p>
                )}
                <p className="text-sm whitespace-pre-wrap text-foreground">
                  {record.body ?? t("detail.inAppBody")}
                </p>
              </section>
              <Button
                variant="outline"
                className="self-start"
                onClick={() => {
                  onShowNotification(record.notification);
                }}
              >
                {t("detail.showNotification")}
              </Button>
            </>
          )}
        </ResponsiveSheetBody>
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
