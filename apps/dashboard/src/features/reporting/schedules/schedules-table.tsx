"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "@schoolhub/ui";
import { CalendarClock } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { Paths } from "@/config/paths";
import { REPORT_SCHEDULE_KEYS } from "@/features/reporting/reporting-permissions";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import { Services, type ReportScheduleQuery, type ReportScheduleRecord } from "@/services";
import {
  SCHEDULE_OWNERS,
  SCHEDULE_STATES,
  SCHEDULES_ACTIONS_COLUMN_ID,
  SCHEDULES_RESOURCE,
  SCHEDULES_URL_FILTERS,
} from "@/services/modules/reporting/schedules/schedules-constant";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import type { ScheduleAction } from "./schedule-access";
import { useScheduleColumns } from "./schedule-columns";
import { ScheduleDialog } from "./schedule-dialog";

const UNSORTED: { id: string; desc: boolean }[] = [];
const SORT_FIELD = {};
const SORTABLE_IDS: readonly string[] = [];

function toFilterQuery({ owner, state }: { owner: string; state: string }) {
  return {
    mine: owner === "" ? undefined : owner === "mine",
    isActive: state === "" ? undefined : state === "active",
  };
}

/** The viewer's schedules, or the whole school's for someone who oversees them, server paginated,
 * with the view state in the URL. */
export function SchedulesTable() {
  const t = useTranslations("reporting.schedules");
  const { data: user } = useCurrentUser();
  const seesEveryone = hasPermission(user, REPORT_SCHEDULE_KEYS.oversee);
  const canCreate = hasPermission(user, REPORT_SCHEDULE_KEYS.create);
  const [target, setTarget] = useState<{
    action: ScheduleAction;
    schedule: ReportScheduleRecord;
  } | null>(null);

  const openAction = useCallback((action: ScheduleAction, schedule: ReportScheduleRecord) => {
    setTarget({ action, schedule });
  }, []);
  const columns = useScheduleColumns(openAction);

  const list = usePagedList<ReportScheduleRecord, "owner" | "state", ReportScheduleQuery>({
    queryModule: SAVED_REPORTING_QUERY_MODULE,
    resource: SCHEDULES_RESOURCE,
    columns,
    urlFilters: SCHEDULES_URL_FILTERS,
    sortField: SORT_FIELD,
    sortableIds: SORTABLE_IDS,
    defaultSorting: UNSORTED,
    actionsColumnId: SCHEDULES_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.reportSchedules.fetchSchedulePage,
  });
  const emptyText = canCreate ? "list.emptyDescription" : "list.emptyReadOnly";
  const isFiltered = list.search !== "" || list.filters.owner !== "" || list.filters.state !== "";

  return (
    <>
      {list.query.isError && !list.isStalePage ? (
        <ReportLoadError
          error={list.query.error}
          fallback={t("list.loadError")}
          onRetry={() => {
            void list.query.refetch();
          }}
        />
      ) : (
        <PagedGridCard
          table={list.table}
          query={list.query}
          totalCount={list.totalCount}
          isStalePage={list.isStalePage}
          caption={t("title")}
          loadErrorMessage={t("list.loadError")}
          filters={
            <>
              <SearchInput
                value={list.searchInput}
                onChange={list.setSearchInput}
                ariaLabel={t("list.search")}
                placeholder={t("list.searchPlaceholder")}
                clearLabel={t("list.clearSearch")}
              />
              {/* Also shown for a link that already filters by it, so it can be undone. */}
              {(seesEveryone || list.filters.owner !== "") && (
                <FilterSelect
                  label={t("list.owner")}
                  allLabel={t("list.anyOwner")}
                  value={list.filters.owner}
                  onChange={(owner) => {
                    list.setFilters({ owner });
                  }}
                  options={SCHEDULE_OWNERS.map((id) => ({ id, name: t(`list.owners.${id}`) }))}
                />
              )}
              <FilterSelect
                label={t("list.state")}
                allLabel={t("list.anyState")}
                value={list.filters.state}
                onChange={(state) => {
                  list.setFilters({ state });
                }}
                options={SCHEDULE_STATES.map((id) => ({ id, name: t(id) }))}
              />
            </>
          }
          emptyState={
            <EmptyState
              icon={CalendarClock}
              title={t(isFiltered ? "list.noMatchTitle" : "list.emptyTitle")}
              description={t(isFiltered ? "list.noMatchDescription" : emptyText)}
              action={
                !isFiltered &&
                canCreate && (
                  <Button variant="outline" asChild>
                    <Link href={Paths.REPORTS_SAVED}>{t("list.toSaved")}</Link>
                  </Button>
                )
              }
            />
          }
        />
      )}
      {target && (
        <ScheduleDialog
          {...target}
          onClose={() => {
            setTarget(null);
          }}
        />
      )}
    </>
  );
}
