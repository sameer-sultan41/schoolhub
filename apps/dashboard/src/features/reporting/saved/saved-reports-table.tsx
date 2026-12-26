"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { BookmarkX } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { ScheduleFormDialog } from "@/features/reporting/schedules/schedule-form-dialog";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportingConfirmDialog } from "@/features/reporting/shared/reporting-confirm-dialog";
import { usePagedList } from "@/hooks/use-paged-list";
import { Services, type SavedReportQuery, type SavedReportRecord } from "@/services";
import {
  SAVED_REPORT_OWNERS,
  SAVED_REPORTS_ACTIONS_COLUMN_ID,
  SAVED_REPORTS_DEFAULT_SORTING,
  SAVED_REPORTS_RESOURCE,
  SAVED_REPORTS_SORT_FIELD,
  SAVED_REPORTS_SORTABLE_IDS,
  SAVED_REPORTS_URL_FILTERS,
} from "@/services/modules/reporting/saved-reports/saved-reports-constant";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { CopiedReportNotice } from "./copied-report-notice";
import { useSavedReportColumns } from "./saved-report-columns";
import { SavedReportFormDialog } from "./saved-report-form-dialog";
import type { SavedReportAction } from "./saved-report-row-actions";

function toFilterQuery({ owner }: { owner: string }) {
  return { mine: owner === "" ? undefined : owner === "mine" };
}

/** The viewer's saved reports and those shared with them, server paginated, with the view state in
 * the URL. Each dialog is mounted only while open. */
export function SavedReportsTable() {
  const t = useTranslations("reporting.saved");
  const [target, setTarget] = useState<{
    action: SavedReportAction;
    record: SavedReportRecord;
  } | null>(null);
  const [copied, setCopied] = useState<SavedReportRecord | null>(null);
  const forgetCopy = (id: string) => {
    setCopied((current) => (current?.id === id ? null : current));
  };

  const openAction = useCallback((action: SavedReportAction, record: SavedReportRecord) => {
    setTarget({ action, record });
  }, []);
  const close = () => {
    setTarget(null);
  };
  const columns = useSavedReportColumns(openAction);

  const list = usePagedList<SavedReportRecord, "owner", SavedReportQuery>({
    queryModule: SAVED_REPORTING_QUERY_MODULE,
    resource: SAVED_REPORTS_RESOURCE,
    columns,
    urlFilters: SAVED_REPORTS_URL_FILTERS,
    sortField: SAVED_REPORTS_SORT_FIELD,
    sortableIds: SAVED_REPORTS_SORTABLE_IDS,
    defaultSorting: SAVED_REPORTS_DEFAULT_SORTING,
    actionsColumnId: SAVED_REPORTS_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.savedReports.fetchSavedReportPage,
  });
  const isFiltered = list.search !== "" || list.filters.owner !== "";

  // The copy as the list last showed it: it may be renamed, or hidden by a filter, since.
  const copiedRow = list.query.data?.items.find(({ id }) => id === copied?.id);
  if (copiedRow && copiedRow !== copied) setCopied(copiedRow);

  function dialog() {
    if (target === null) return null;
    const { action, record } = target;
    switch (action) {
      case "schedule":
        return (
          <ScheduleFormDialog
            savedReport={record}
            onScheduled={() => {
              forgetCopy(record.id);
            }}
            onClose={close}
          />
        );
      case "edit":
        return <SavedReportFormDialog record={record} onClose={close} />;
      case "copy":
        return (
          <ReportingConfirmDialog
            title={t("copy.title", { name: record.name })}
            description={t("copy.description")}
            confirmLabel={t("copy.confirm")}
            action={() => Services.savedReports.copySavedReport(record.id)}
            doneMessage={({ name }) => t("copy.done", { name })}
            onDone={setCopied}
            onClose={close}
          />
        );
      case "delete":
        return (
          <ReportingConfirmDialog
            title={t("delete.title", { name: record.name })}
            description={t(record.visibility === "private" ? "delete.own" : "delete.shared")}
            confirmLabel={t("delete.confirm")}
            isDestructive
            action={() => Services.savedReports.deleteSavedReport(record.id)}
            doneMessage={() => t("delete.done")}
            onDone={() => {
              forgetCopy(record.id);
            }}
            conflictText={t("delete.scheduled")}
            onClose={close}
          />
        );
    }
  }

  return (
    <div className="space-y-4">
      {copied && (
        <CopiedReportNotice
          record={copied}
          onSchedule={() => {
            openAction("schedule", copied);
          }}
        />
      )}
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
              <FilterSelect
                label={t("list.owner")}
                allLabel={t("list.anyOwner")}
                value={list.filters.owner}
                onChange={(owner) => {
                  list.setFilters({ owner });
                }}
                options={SAVED_REPORT_OWNERS.map((id) => ({ id, name: t(`list.owners.${id}`) }))}
              />
            </>
          }
          emptyState={
            <EmptyState
              icon={BookmarkX}
              title={t(isFiltered ? "list.noMatchTitle" : "list.emptyTitle")}
              description={t(isFiltered ? "list.noMatchDescription" : "list.emptyDescription")}
            />
          }
        />
      )}
      {dialog()}
    </div>
  );
}
