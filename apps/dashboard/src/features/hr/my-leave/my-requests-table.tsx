"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { CalendarOff } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { Services, type StaffLeavePageQuery, type StaffLeaveRequestRecord } from "@/services";
import {
  MY_LEAVE_ACTIONS_COLUMN_ID,
  MY_LEAVE_DEFAULT_SORTING,
  MY_LEAVE_SORTABLE_IDS,
  MY_LEAVE_SORT_FIELD,
  MY_LEAVE_URL_FILTERS,
  STAFF_LEAVE_MINE_RESOURCE,
  STAFF_LEAVE_QUERY_MODULE,
  STAFF_LEAVE_STATUSES,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { statusFilterToStaffStatus } from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";
import { CancelRequestDialog } from "./cancel-request-dialog";
import { useMyRequestsColumns } from "./my-requests-columns";
import { RequestTimelineSheet } from "./request-timeline-sheet";
import { useStaffLeaveTypes } from "./use-staff-leave-types";

function toFilterQuery(filters: { status: string; type: string }) {
  return {
    status: statusFilterToStaffStatus(filters.status),
    leaveTypeId: filters.type || undefined,
    // The endpoint also serves an approver's and HR's rows; My leave is the caller's own.
    mine: true,
  };
}

/**
 * The viewer's leave requests, server paged, newest first, filtered by status and type, with
 * the view in the URL (ADR-0024). A row opens its approval timeline in a sheet; Cancel withdraws
 * one that has not started.
 */
export function MyRequestsTable() {
  const t = useTranslations("hr.myLeave");
  const tAttendance = useTranslations("attendance");
  const [opened, setOpened] = useState<StaffLeaveRequestRecord | null>(null);
  const [cancelling, setCancelling] = useState<StaffLeaveRequestRecord | null>(null);
  const { data: user } = useCurrentUser();
  const canCancel = hasPermission(user, "hr.leave-request.update");
  // The filter keeps retired types: an old request may name one.
  const types = useStaffLeaveTypes({ activeOnly: false });

  const handleOpen = useCallback((request: StaffLeaveRequestRecord) => {
    setOpened(request);
  }, []);
  const handleCancel = useCallback((request: StaffLeaveRequestRecord) => {
    setCancelling(request);
  }, []);
  const columns = useMyRequestsColumns(canCancel, handleOpen, handleCancel);

  const list = usePagedList<StaffLeaveRequestRecord, "status" | "type", StaffLeavePageQuery>({
    queryModule: STAFF_LEAVE_QUERY_MODULE,
    resource: STAFF_LEAVE_MINE_RESOURCE,
    columns,
    urlFilters: MY_LEAVE_URL_FILTERS,
    sortField: MY_LEAVE_SORT_FIELD,
    sortableIds: MY_LEAVE_SORTABLE_IDS,
    defaultSorting: MY_LEAVE_DEFAULT_SORTING,
    actionsColumnId: MY_LEAVE_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.staffLeaveRequests.fetchStaffLeavePage,
  });
  const hasActiveFilter = list.filters.status !== FILTER_ALL || list.filters.type !== "";

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <>
            <FilterSelect
              label={t("filters.status")}
              allLabel={t("filters.all")}
              value={list.filters.status === FILTER_ALL ? "" : list.filters.status}
              options={STAFF_LEAVE_STATUSES.map((status) => ({
                id: status,
                name: tAttendance(`requestStatus.${status}`),
              }))}
              onChange={(status) => {
                list.setFilters({ status: status || FILTER_ALL });
              }}
            />
            <FilterSelect
              label={t("filters.type")}
              allLabel={t("filters.all")}
              value={list.filters.type}
              options={types.data ?? []}
              onChange={(type) => {
                list.setFilters({ type });
              }}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={CalendarOff}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      <RequestTimelineSheet
        request={opened}
        onOpenChange={(open) => {
          if (!open) setOpened(null);
        }}
      />
      {cancelling && (
        <CancelRequestDialog
          request={cancelling}
          onOpenChange={(open) => {
            if (!open) setCancelling(null);
          }}
        />
      )}
    </>
  );
}
