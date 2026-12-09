"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import {
  DELIVERY_STATUS_BADGE,
  DELIVERY_STATUS_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { queryKeys } from "@/lib/query-client";
import { Services, type DeliveryLogsFilters, type DeliveryStatus } from "@/services";
import {
  DELIVERY_LOGS_QUERY_MODULE,
  DELIVERY_STATUSES,
  DELIVERY_SUMMARY_RESOURCE,
} from "@/services/modules/delivery-logs/delivery-logs-constant";

function isStatus(value: string): value is DeliveryStatus {
  return DELIVERY_STATUSES.some((status) => status === value);
}

/** Counts by status over the list's own filters (`:summary?group_by=status`). */
export function DeliverySummary({ filters }: { filters: DeliveryLogsFilters }) {
  const t = useTranslations("communication.delivery.summary");
  const locale = useLocale();
  const query = useQuery({
    queryKey: queryKeys.list(DELIVERY_LOGS_QUERY_MODULE, DELIVERY_SUMMARY_RESOURCE, {
      ...filters,
      groupBy: "status",
    }),
    queryFn: () => Services.deliveryLogs.fetchDeliverySummary(filters, "status"),
  });

  if (query.isPending) return <Skeleton className="h-6 w-64" />;
  if (query.isError) return <p className="text-sm text-muted-foreground">{t("unavailable")}</p>;
  if (query.data.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("label")}>
      {query.data.map((row) => (
        <li key={row.group} className="flex items-center gap-1.5 text-sm text-foreground">
          {isStatus(row.group) ? (
            <CommunicationStatusBadge
              status={row.group}
              labels={DELIVERY_STATUS_LABEL_KEY}
              variants={DELIVERY_STATUS_BADGE}
            />
          ) : (
            row.group
          )}
          <span className="font-medium">{row.count.toLocaleString(locale)}</span>
        </li>
      ))}
    </ul>
  );
}
