"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { History } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { usePagedList } from "@/hooks/use-paged-list";
import {
  Services,
  type ReportRunQuery,
  type ReportRunRecord,
  type ReportScheduleRecord,
} from "@/services";
import { SCHEDULE_RUNS_RESOURCE } from "@/services/modules/reporting/schedules/schedules-constant";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { useRunColumns } from "./run-columns";

/** The runs take no filter and no sort: newest first. */
const NO_FILTERS = {};
const NO_SORT: { id: string; desc: boolean }[] = [];
const NO_IDS: readonly string[] = [];
const noFilterQuery = () => ({});

/** Every time a schedule was due, each opening onto what happened for every recipient. */
export function RunsTable({ schedule }: { schedule: ReportScheduleRecord }) {
  const t = useTranslations("reporting.schedules.runs");
  const columns = useRunColumns(schedule.timezone);

  const list = usePagedList<ReportRunRecord, never, ReportRunQuery>({
    queryModule: SAVED_REPORTING_QUERY_MODULE,
    resource: `${SCHEDULE_RUNS_RESOURCE}/${schedule.id}`,
    columns,
    urlFilters: NO_FILTERS,
    sortField: NO_FILTERS,
    sortableIds: NO_IDS,
    defaultSorting: NO_SORT,
    actionsColumnId: "actions",
    showActions: false,
    expandableRows: true,
    toFilterQuery: noFilterQuery,
    fetchPage: (query) => Services.reportSchedules.fetchRunPage(schedule.id, query),
  });

  return (
    <PagedGridCard
      table={list.table}
      query={list.query}
      totalCount={list.totalCount}
      isStalePage={list.isStalePage}
      caption={t("title")}
      loadErrorMessage={t("loadError")}
      filters={<h2 className="text-base font-semibold">{t("title")}</h2>}
      emptyState={
        <EmptyState
          icon={History}
          title={t("emptyTitle")}
          description={t(schedule.is_active ? "emptyDescription" : "emptyPaused")}
        />
      }
    />
  );
}
