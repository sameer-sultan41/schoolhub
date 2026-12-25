"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Users } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { DeleteTransportDialog } from "@/features/transport/shared/delete-transport-dialog";
import { RIDE_STATE_KEYS } from "@/features/transport/shared/transport-labels";
import { TransportListEmpty } from "@/features/transport/shared/transport-list-empty";
import { ASSIGNMENT_KEYS, ROUTE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { useAcademicSessions } from "@/hooks/use-reference-data";
import { todayIsoDate } from "@/lib/helpers";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { Services, type AssignmentRecord, type AssignmentsQuery } from "@/services";
import { LOCKED_SESSION_STATUSES } from "@/services/modules/school-organization/school-organization-constant";
import {
  ANY_RIDE,
  ASSIGNMENT_STATUSES,
  ASSIGNMENTS_DEFAULT_SORTING,
  ASSIGNMENTS_LIST_RESOURCE,
  ASSIGNMENTS_SORT_FIELD,
  ASSIGNMENTS_SORTABLE_IDS,
  ASSIGNMENTS_URL_FILTERS,
} from "@/services/modules/transport/assignments/assignments-constant";
import { toAssignmentFilters } from "@/services/modules/transport/assignments/assignments-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { AssignRideDialog } from "./assign-ride-dialog";
import { useAssignmentColumns } from "./assignment-columns";
import type { RideAction } from "./assignment-row-actions";
import { EndRideDialog } from "./end-ride-dialog";
import { useActiveRoutes } from "./use-active-routes";

type Target = { action: RideAction; ride: AssignmentRecord };

/** Who rides, today unless a status is chosen. A crew member gets only their own routes' riders
 * (the API narrows the list). */
export function AssignmentsTable() {
  const t = useTranslations("transport");
  const today = todayIsoDate();
  const [target, setTarget] = useState<Target | null>(null);
  const { data: currentUser } = useCurrentUser();
  const canAssign = hasPermission(currentUser, ASSIGNMENT_KEYS.assign);
  const canReadRoutes = hasPermission(currentUser, ROUTE_KEYS.view);
  const seesEveryRider = hasAnyPermission(currentUser, [
    ASSIGNMENT_KEYS.assign,
    ASSIGNMENT_KEYS.approve,
    ROUTE_KEYS.update,
  ]);
  const { data: routes } = useActiveRoutes({ enabled: canReadRoutes });
  const { data: sessions } = useAcademicSessions();

  const handleAction = useCallback((action: RideAction, ride: AssignmentRecord) => {
    setTarget({ action, ride });
  }, []);
  const isWritable = useCallback(
    (ride: AssignmentRecord) =>
      !sessions?.some(
        (session) =>
          session.id === ride.academic_session_id &&
          LOCKED_SESSION_STATUSES.includes(session.status),
      ),
    [sessions],
  );
  const columns = useAssignmentColumns({
    today,
    linksRoutes: canReadRoutes,
    isWritable,
    onAction: handleAction,
  });

  const list = usePagedList<
    AssignmentRecord,
    keyof typeof ASSIGNMENTS_URL_FILTERS,
    AssignmentsQuery
  >({
    queryModule: TRANSPORT_QUERY_MODULE,
    resource: ASSIGNMENTS_LIST_RESOURCE,
    columns,
    urlFilters: ASSIGNMENTS_URL_FILTERS,
    sortField: ASSIGNMENTS_SORT_FIELD,
    sortableIds: ASSIGNMENTS_SORTABLE_IDS,
    defaultSorting: ASSIGNMENTS_DEFAULT_SORTING,
    actionsColumnId: TRANSPORT_ACTIONS_COLUMN_ID,
    showActions: canAssign,
    toFilterQuery: (filters) => toAssignmentFilters(filters, today),
    fetchPage: Services.transportAssignments.fetchAssignmentPage,
  });
  const { filters, setFilters } = list;
  const isFiltered = list.search !== "" || Object.values(filters).some((value) => value !== "");

  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("assignments.caption")}
        loadErrorMessage={t("assignments.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("assignments.search")}
              placeholder={t("assignments.searchPlaceholder")}
              clearLabel={t("list.clearSearch")}
            />
            <FilterSelect
              label={t("assignments.show")}
              allLabel={t("assignments.ridingToday")}
              value={filters.status}
              onChange={(status) => {
                setFilters({ status });
              }}
              options={[
                ...ASSIGNMENT_STATUSES.map((id) => ({ id, name: t(RIDE_STATE_KEYS[id]) })),
                { id: ANY_RIDE, name: t("assignments.anyRide") },
              ]}
            />
            {canReadRoutes && (
              <FilterSelect
                label={t("assignments.route")}
                allLabel={t("assignments.allRoutes")}
                value={filters.route}
                onChange={(route) => {
                  setFilters({ route });
                }}
                options={routes ?? []}
              />
            )}
            <FilterSelect
              label={t("assignments.session")}
              allLabel={t("assignments.allSessions")}
              value={filters.session}
              onChange={(session) => {
                setFilters({ session });
              }}
              options={sessions ?? []}
            />
          </>
        }
        emptyState={
          <TransportListEmpty
            icon={Users}
            isFiltered={isFiltered}
            title={t("assignments.emptyTitle")}
            description={
              currentUser === undefined || seesEveryRider
                ? t("assignments.emptyDescription")
                : t("assignments.emptyOwnDescription")
            }
          />
        }
      />
      {target?.action === "change" && (
        <AssignRideDialog open onOpenChange={close} ride={target.ride} />
      )}
      {target?.action === "end" && <EndRideDialog open onOpenChange={close} ride={target.ride} />}
      {target?.action === "delete" && (
        <DeleteTransportDialog
          open
          onOpenChange={close}
          title={t("assignments.deleteTitle", { name: target.ride.student_name })}
          description={t("assignments.deleteDescription")}
          deletedMessage={t("assignments.deleted", { name: target.ride.student_name })}
          remove={() => Services.transportAssignments.deleteAssignment(target.ride.id)}
        />
      )}
    </>
  );
}
