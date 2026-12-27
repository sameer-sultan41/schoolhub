"use client";

import { useLocale, useTranslations } from "next-intl";
import { Badge, type BadgeProps } from "@schoolhub/ui";

import { enumBadge } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { ReportDeliveryStatus, ReportRunRecord } from "@/services";
import { ScheduleTime } from "./schedule-time";
import { useScheduleLabels } from "./use-schedule-labels";

const STATUS_VARIANT: Record<ReportDeliveryStatus, NonNullable<BadgeProps["variant"]>> = {
  pending: "info",
  delivered: "success",
  skipped: "warning",
  failed: "destructive",
};

export interface RunDeliveriesProps {
  run: ReportRunRecord;
  /** The schedule's own time zone. */
  timeZone: string;
}

/** What happened for each recipient of one run, with the reason when nothing was sent. */
export function RunDeliveries({ run, timeZone }: RunDeliveriesProps) {
  const t = useTranslations("reporting.schedules");
  const locale = useLocale();
  const labels = useScheduleLabels();

  return (
    <ul
      aria-label={t("runs.recipientsOf", { date: formatDate(run.local_date, locale) })}
      className="divide-y divide-border px-4 py-2"
    >
      {run.deliveries.map((delivery) => (
        <li
          key={delivery.user_id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
        >
          <bdi className="min-w-40 font-medium wrap-anywhere">
            {delivery.user_name ?? t("gone")}
          </bdi>
          <Badge variant={enumBadge(STATUS_VARIANT, delivery.status, "info")} appearance="light">
            {labels.deliveryStatus(delivery.status)}
          </Badge>
          {delivery.reason !== null && (
            <span className="text-muted-foreground">{labels.reason(delivery.reason)}</span>
          )}
          {delivery.delivered_at !== null && (
            <span className="text-muted-foreground">
              <ScheduleTime instant={delivery.delivered_at} timeZone={timeZone} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
