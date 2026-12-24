"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@schoolhub/ui";
import { History } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import {
  STAFF_HISTORY_QUERY_MODULE,
  STAFF_HISTORY_RESOURCE,
} from "@/services/modules/staff-history/staff-history-constant";
import { useHistoryEventText } from "./use-history-event-text";

/**
 * One staff member's employment history, oldest first as the API orders it: joining, designation
 * and department changes, qualifications, documents, approved leave, monthly attendance and exit.
 */
export function StaffHistoryTimeline({ staffId }: { staffId: string }) {
  const t = useTranslations("hr.staffHistory");
  const locale = useLocale();
  const eventText = useHistoryEventText();
  const history = useQuery({
    queryKey: queryKeys.detail(STAFF_HISTORY_QUERY_MODULE, STAFF_HISTORY_RESOURCE, staffId),
    queryFn: () => Services.staffHistory.fetchStaffHistory(staffId),
  });

  if (history.isError) {
    const notFound = history.error instanceof ApiError && history.error.isNotFound;
    return (
      <LoadErrorCard
        message={notFound ? t("notFound") : t("loadError")}
        onRetry={() => {
          void history.refetch();
        }}
      />
    );
  }
  if (history.data === undefined) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (history.data.length === 0) {
    return (
      <EmptyState icon={History} title={t("emptyTitle")} description={t("emptyDescription")} />
    );
  }

  return (
    <ol aria-label={t("title")} className="flex flex-col gap-4 border-s border-border ps-4">
      {history.data.map((event, index) => {
        const text = eventText(event);
        return (
          <li key={`${event.kind}-${event.date}-${index}`} className="flex flex-col gap-0.5">
            <time dateTime={event.date} className="text-xs text-muted-foreground">
              {formatDate(event.date, locale)}
            </time>
            <span className="text-sm font-medium text-foreground">{text.title}</span>
            {text.description && (
              <span className="text-sm text-muted-foreground">{text.description}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
