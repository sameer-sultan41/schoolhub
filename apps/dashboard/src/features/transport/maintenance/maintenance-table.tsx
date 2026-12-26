"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Wrench } from "lucide-react";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import {
  MAINTENANCE_STATUS_KEYS,
  MAINTENANCE_TYPE_KEYS,
} from "@/features/transport/shared/transport-labels";
import { TransportListEmpty } from "@/features/transport/shared/transport-list-empty";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import { MAINTENANCE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { todayIsoDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type MaintenanceQuery, type MaintenanceRecord } from "@/services";
import {
  MAINTENANCE_DEFAULT_SORTING,
  MAINTENANCE_DUE_FILTERS,
  MAINTENANCE_LIST_RESOURCE,
  MAINTENANCE_SORT_FIELD,
  MAINTENANCE_SORTABLE_IDS,
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
  MAINTENANCE_URL_FILTERS,
} from "@/services/modules/transport/maintenance/maintenance-constant";
import { toMaintenanceFilters } from "@/services/modules/transport/maintenance/maintenance-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { useMaintenanceColumns } from "./maintenance-columns";
import { MaintenanceActionDialog } from "./maintenance-dialogs";
import type { MaintenanceAction } from "./maintenance-row-actions";
import { useAllVehicles } from "./use-all-vehicles";

/** The jobs, server paginated, sorted, searched and filtered, with each job's dialogs. */
export function MaintenanceTable() {
  const t = useTranslations("transport");
  const [target, setTarget] = useState<{
    action: MaintenanceAction;
    job: MaintenanceRecord;
  } | null>(null);
  const { data: currentUser } = useCurrentUser();
  const { options: campuses } = useCampusOptions();
  const { canRead: canFilterByVehicle, vehicles } = useAllVehicles();

  const handleAction = useCallback((action: MaintenanceAction, job: MaintenanceRecord) => {
    setTarget({ action, job });
  }, []);
  const columns = useMaintenanceColumns(handleAction);

  const list = usePagedList<
    MaintenanceRecord,
    keyof typeof MAINTENANCE_URL_FILTERS,
    MaintenanceQuery
  >({
    queryModule: TRANSPORT_QUERY_MODULE,
    resource: MAINTENANCE_LIST_RESOURCE,
    columns,
    urlFilters: MAINTENANCE_URL_FILTERS,
    sortField: MAINTENANCE_SORT_FIELD,
    sortableIds: MAINTENANCE_SORTABLE_IDS,
    defaultSorting: MAINTENANCE_DEFAULT_SORTING,
    actionsColumnId: TRANSPORT_ACTIONS_COLUMN_ID,
    showActions: hasPermission(currentUser, MAINTENANCE_KEYS.update),
    toFilterQuery: (filters) => toMaintenanceFilters(filters, todayIsoDate()),
    fetchPage: Services.vehicleMaintenance.fetchMaintenancePage,
  });
  const { filters, setFilters } = list;
  const isFiltered = list.search !== "" || Object.values(filters).some((value) => value !== "");

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("maintenance.caption")}
        loadErrorMessage={t("maintenance.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("maintenance.search")}
              placeholder={t("maintenance.searchPlaceholder")}
              clearLabel={t("list.clearSearch")}
            />
            <FilterSelect
              label={t("fields.status")}
              allLabel={t("list.allStatuses")}
              value={filters.status}
              onChange={(status) => {
                setFilters({ status });
              }}
              options={MAINTENANCE_STATUSES.map((id) => ({
                id,
                name: t(MAINTENANCE_STATUS_KEYS[id]),
              }))}
            />
            <FilterSelect
              label={t("maintenance.type")}
              allLabel={t("list.allTypes")}
              value={filters.type}
              onChange={(type) => {
                setFilters({ type });
              }}
              options={MAINTENANCE_TYPES.map((id) => ({ id, name: t(MAINTENANCE_TYPE_KEYS[id]) }))}
            />
            {canFilterByVehicle && (
              <FilterSelect
                label={t("fields.vehicle")}
                allLabel={t("maintenance.allVehicles")}
                value={filters.vehicle}
                onChange={(vehicle) => {
                  setFilters({ vehicle });
                }}
                options={vehicles.map(({ id, registration_no: name }) => ({ id, name }))}
              />
            )}
            <FilterSelect
              label={t("fields.campus")}
              allLabel={t("list.anyCampus")}
              value={filters.campus}
              onChange={(campus) => {
                setFilters({ campus });
              }}
              options={campuses}
            />
            <FilterSelect
              label={t("maintenance.nextDue")}
              allLabel={t("maintenance.anyDue")}
              value={filters.due}
              onChange={(due) => {
                setFilters({ due });
              }}
              options={MAINTENANCE_DUE_FILTERS.map((id) => ({
                id,
                name: t(`maintenance.due.${id}`),
              }))}
            />
            <DateRangeInputs
              from={filters.from}
              to={filters.to}
              fromLabel={t("maintenance.performedFrom")}
              toLabel={t("maintenance.performedTo")}
              onChange={setFilters}
            />
          </>
        }
        emptyState={
          <TransportListEmpty
            icon={Wrench}
            isFiltered={isFiltered}
            title={t("maintenance.emptyTitle")}
            description={t("maintenance.emptyDescription")}
          />
        }
      />
      {target && (
        <MaintenanceActionDialog
          action={target.action}
          job={target.job}
          onOpenChange={(open) => {
            if (!open) setTarget(null);
          }}
        />
      )}
    </>
  );
}
