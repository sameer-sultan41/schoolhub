"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Route as RouteIcon } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { DeleteTransportDialog } from "@/features/transport/shared/delete-transport-dialog";
import { ACTIVE_STATUS_KEYS, ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { TransportListEmpty } from "@/features/transport/shared/transport-list-empty";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import { ROUTE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import { Services, type RouteRecord, type RoutesQuery } from "@/services";
import { TRANSPORT_ACTIVE_STATUSES } from "@/services/modules/transport/drivers/drivers-constant";
import {
  ROUTE_SHIFTS,
  ROUTES_DEFAULT_SORTING,
  ROUTES_LIST_RESOURCE,
  ROUTES_SORT_FIELD,
  ROUTES_SORTABLE_IDS,
  ROUTES_URL_FILTERS,
} from "@/services/modules/transport/routes/routes-constant";
import { toRouteFilters } from "@/services/modules/transport/routes/routes-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { useRouteColumns } from "./route-columns";
import { RouteFormDialog } from "./route-form-dialog";

type Target = { action: "edit" | "delete"; record: RouteRecord };

/** The routes with their vehicle, driver and cover status. A viewer without
 * `transport.route.update` gets only the routes they run (the API narrows the list). */
export function RoutesTable() {
  const t = useTranslations("transport");
  const [target, setTarget] = useState<Target | null>(null);
  const { data: currentUser } = useCurrentUser();
  const canEdit = hasPermission(currentUser, ROUTE_KEYS.update);
  const canDelete = hasPermission(currentUser, ROUTE_KEYS.delete);
  const { options: campuses, campusName } = useCampusOptions();

  const handleEdit = useCallback((record: RouteRecord) => {
    setTarget({ action: "edit", record });
  }, []);
  const handleDelete = useCallback((record: RouteRecord) => {
    setTarget({ action: "delete", record });
  }, []);
  const columns = useRouteColumns({
    canEdit,
    canDelete,
    campusName,
    onEdit: handleEdit,
    onDelete: handleDelete,
  });

  const list = usePagedList<RouteRecord, keyof typeof ROUTES_URL_FILTERS, RoutesQuery>({
    queryModule: TRANSPORT_QUERY_MODULE,
    resource: ROUTES_LIST_RESOURCE,
    columns,
    urlFilters: ROUTES_URL_FILTERS,
    sortField: ROUTES_SORT_FIELD,
    sortableIds: ROUTES_SORTABLE_IDS,
    defaultSorting: ROUTES_DEFAULT_SORTING,
    actionsColumnId: TRANSPORT_ACTIONS_COLUMN_ID,
    showActions: canEdit || canDelete,
    toFilterQuery: toRouteFilters,
    fetchPage: Services.transportRoutes.fetchRoutePage,
  });
  const { filters, setFilters } = list;
  const isFiltered = list.search !== "" || Object.values(filters).some((value) => value !== "");
  const isOwnRoutesOnly = currentUser !== undefined && !canEdit;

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
        caption={t("routes.caption")}
        loadErrorMessage={t("routes.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("routes.search")}
              placeholder={t("routes.searchPlaceholder")}
              clearLabel={t("list.clearSearch")}
            />
            <FilterSelect
              label={t("fields.status")}
              allLabel={t("list.allStatuses")}
              value={filters.status}
              onChange={(status) => {
                setFilters({ status });
              }}
              options={TRANSPORT_ACTIVE_STATUSES.map((id) => ({
                id,
                name: t(ACTIVE_STATUS_KEYS[id]),
              }))}
            />
            <FilterSelect
              label={t("fields.shift")}
              allLabel={t("list.allShifts")}
              value={filters.shift}
              onChange={(shift) => {
                setFilters({ shift });
              }}
              options={ROUTE_SHIFTS.map((id) => ({ id, name: t(ROUTE_SHIFT_KEYS[id]) }))}
            />
            <FilterSelect
              label={t("fields.campus")}
              allLabel={t("list.anyCampus")}
              value={filters.campus}
              onChange={(campus) => {
                setFilters({ campus });
              }}
              options={campuses}
            />
          </>
        }
        emptyState={
          <TransportListEmpty
            icon={RouteIcon}
            isFiltered={isFiltered}
            title={isOwnRoutesOnly ? t("routes.emptyOwnTitle") : t("routes.emptyTitle")}
            description={
              isOwnRoutesOnly ? t("routes.emptyOwnDescription") : t("routes.emptyDescription")
            }
          />
        }
      />
      {target?.action === "edit" && (
        <RouteFormDialog open onOpenChange={close} record={target.record} />
      )}
      {target?.action === "delete" && (
        <DeleteTransportDialog
          open
          onOpenChange={close}
          title={t("routes.deleteTitle", { name: target.record.name })}
          description={t("routes.deleteDescription")}
          deletedMessage={t("routes.deleted", { name: target.record.name })}
          remove={() => Services.transportRoutes.deleteRoute(target.record.id)}
        />
      )}
    </>
  );
}
