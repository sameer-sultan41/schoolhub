"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, cn, Skeleton } from "@schoolhub/ui";
import { ChevronRight } from "lucide-react";

import { enumBadge } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { ReportDeliveryStatus, ReportRunRecord } from "@/services";
import { RunDeliveries } from "./run-deliveries";
import { RUN_STATUS_VARIANT } from "./schedule-state";
import { useScheduleLabels } from "./use-schedule-labels";

const COUNTED: readonly ReportDeliveryStatus[] = ["delivered", "skipped", "failed", "pending"];

const countOf = (run: ReportRunRecord, status: ReportDeliveryStatus) =>
  run.deliveries.filter((delivery) => delivery.status === status).length;

/** How a run ended. One that finished can still have left people out. */
function RunResult({ run }: { run: ReportRunRecord }) {
  const t = useTranslations("reporting.schedules.runs");
  const labels = useScheduleLabels();
  const hasSkipped = run.status === "succeeded" && countOf(run, "skipped") > 0;
  const skippedLabel = t(countOf(run, "delivered") === 0 ? "allSkipped" : "someSkipped");

  return (
    <div className="flex max-w-sm flex-col items-start gap-1">
      <Badge
        variant={hasSkipped ? "warning" : enumBadge(RUN_STATUS_VARIANT, run.status, "info")}
        appearance="light"
      >
        {hasSkipped ? skippedLabel : labels.runStatus(run.status)}
      </Badge>
      {run.reason !== null && (
        <span className="text-xs text-muted-foreground">{labels.reason(run.reason)}</span>
      )}
    </div>
  );
}

function RunCounts({ run }: { run: ReportRunRecord }) {
  const t = useTranslations("reporting.schedules.runs");
  const locale = useLocale();
  const counts = COUNTED.map((status) => ({ status, count: countOf(run, status) }))
    .filter(({ count }) => count > 0)
    .map(({ status, count }) => t(`count.${status}`, { count }));
  return counts.length === 0
    ? t("nobody")
    : new Intl.ListFormat(locale, { type: "unit" }).format(counts);
}

/** The run history's columns. The first opens a run onto its recipients. */
export function useRunColumns(timeZone: string): ColumnDef<ReportRunRecord>[] {
  const t = useTranslations("reporting.schedules.runs");
  const locale = useLocale();

  return useMemo<ColumnDef<ReportRunRecord>[]>(
    () => [
      {
        id: "recipients",
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t("recipients")}</span>,
        cell: ({ row }) =>
          row.original.deliveries.length > 0 && (
            <Button
              variant="ghost"
              mode="icon"
              size="sm"
              aria-expanded={row.getIsExpanded()}
              aria-label={t(row.getIsExpanded() ? "hide" : "show", {
                date: formatDate(row.original.local_date, locale),
              })}
              onClick={row.getToggleExpandedHandler()}
            >
              <ChevronRight
                className={cn(
                  "size-4 transition-transform",
                  row.getIsExpanded() ? "rotate-90" : "rtl:rotate-180",
                )}
                aria-hidden="true"
              />
            </Button>
          ),
        meta: {
          headerTitle: t("recipients"),
          skeleton: <Skeleton className="size-7 rounded-md" />,
          expandedContent: (run) => <RunDeliveries run={run} timeZone={timeZone} />,
        },
      },
      {
        id: "date",
        enableSorting: false,
        header: () => t("date"),
        cell: ({ row }) => formatDate(row.original.local_date, locale),
        meta: { headerTitle: t("date"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "result",
        enableSorting: false,
        header: () => t("result"),
        cell: ({ row }) => <RunResult run={row.original} />,
        meta: { headerTitle: t("result"), skeleton: <Skeleton className="h-5 w-24" /> },
      },
      {
        id: "counts",
        enableSorting: false,
        header: () => t("sentTo"),
        cell: ({ row }) => <RunCounts run={row.original} />,
        meta: { headerTitle: t("sentTo"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
    ],
    [t, locale, timeZone],
  );
}
