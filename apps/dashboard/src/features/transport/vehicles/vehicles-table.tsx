"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Bus } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import {
  VEHICLE_STATUS_KEYS,
  VEHICLE_TYPE_KEYS,
} from "@/features/transport/shared/transport-labels";
import { TransportListEmpty } from "@/features/transport/shared/transport-list-empty";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import { VEHICLE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { todayIsoDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type VehicleRecord, type VehiclesQuery } from "@/services";
import {
  VEHICLE_EXPIRY_FILTERS,
  VEHICLE_STATUSES,
  VEHICLE_TYPES,
  VEHICLES_DEFAULT_SORTING,
  VEHICLES_LIST_RESOURCE,
  VEHICLES_SORT_FIELD,
  VEHICLES_SORTABLE_IDS,
  VEHICLES_URL_FILTERS,
} from "@/services/modules/transport/vehicles/vehicles-constant";
import { toVehicleFilters } from "@/services/modules/transport/vehicles/vehicles-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { RetireVehicleDialog } from "./retire-vehicle-dialog";
import { useVehicleColumns } from "./vehicle-columns";
import { VehicleFormDialog } from "./vehicle-form-dialog";

type Target = { action: "edit" | "retire"; record: VehicleRecord };

/** The fleet, server paginated, sorted, searched and filtered, with its edit and retire dialogs.
 * The view state lives in the URL; a dialog is mounted only while open. */
export function VehiclesTable() {
  const t = useTranslations("transport");
  const [target, setTarget] = useState<Target | null>(null);
  const { data: currentUser } = useCurrentUser();
  const canEdit = hasPermission(currentUser, VEHICLE_KEYS.update);
  const canRetire = hasPermission(currentUser, VEHICLE_KEYS.delete);
  const { options: campuses, campusName } = useCampusOptions();

  const handleEdit = useCallback((record: VehicleRecord) => {
    setTarget({ action: "edit", record });
  }, []);
  const handleRetire = useCallback((record: VehicleRecord) => {
    setTarget({ action: "retire", record });
  }, []);
  const columns = useVehicleColumns({
    canEdit,
    canRetire,
    campusName,
    onEdit: handleEdit,
    onRetire: handleRetire,
  });

  const list = usePagedList<VehicleRecord, keyof typeof VEHICLES_URL_FILTERS, VehiclesQuery>({
    queryModule: TRANSPORT_QUERY_MODULE,
    resource: VEHICLES_LIST_RESOURCE,
    columns,
    urlFilters: VEHICLES_URL_FILTERS,
    sortField: VEHICLES_SORT_FIELD,
    sortableIds: VEHICLES_SORTABLE_IDS,
    defaultSorting: VEHICLES_DEFAULT_SORTING,
    actionsColumnId: TRANSPORT_ACTIONS_COLUMN_ID,
    showActions: canEdit || canRetire,
    toFilterQuery: (filters) => toVehicleFilters(filters, todayIsoDate()),
    fetchPage: Services.vehicles.fetchVehiclePage,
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
        caption={t("vehicles.caption")}
        loadErrorMessage={t("vehicles.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("vehicles.search")}
              placeholder={t("vehicles.searchPlaceholder")}
              clearLabel={t("list.clearSearch")}
            />
            <FilterSelect
              label={t("fields.status")}
              allLabel={t("list.allStatuses")}
              value={filters.status}
              onChange={(status) => {
                setFilters({ status });
              }}
              options={VEHICLE_STATUSES.map((id) => ({ id, name: t(VEHICLE_STATUS_KEYS[id]) }))}
            />
            <FilterSelect
              label={t("fields.vehicleType")}
              allLabel={t("list.allTypes")}
              value={filters.type}
              onChange={(type) => {
                setFilters({ type });
              }}
              options={VEHICLE_TYPES.map((id) => ({ id, name: t(VEHICLE_TYPE_KEYS[id]) }))}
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
            <FilterSelect
              label={t("list.due")}
              allLabel={t("list.anyExpiry")}
              value={filters.due}
              onChange={(due) => {
                setFilters({ due });
              }}
              options={VEHICLE_EXPIRY_FILTERS.map((id) => ({
                id,
                name: t(`vehicles.due.${id}`),
              }))}
            />
          </>
        }
        emptyState={
          <TransportListEmpty
            icon={Bus}
            isFiltered={isFiltered}
            title={t("vehicles.emptyTitle")}
            description={t("vehicles.emptyDescription")}
          />
        }
      />
      {target?.action === "edit" && (
        <VehicleFormDialog open onOpenChange={close} record={target.record} />
      )}
      {target?.action === "retire" && (
        <RetireVehicleDialog open onOpenChange={close} vehicle={target.record} />
      )}
    </>
  );
}
