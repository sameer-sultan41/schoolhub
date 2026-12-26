"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { IdCard } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import {
  ACTIVE_STATUS_KEYS,
  TRANSPORT_ROLE_KEYS,
} from "@/features/transport/shared/transport-labels";
import { TransportListEmpty } from "@/features/transport/shared/transport-list-empty";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import { DRIVER_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { todayIsoDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type DriverRecord, type DriversQuery } from "@/services";
import {
  DRIVER_LICENCE_DUE,
  DRIVERS_DEFAULT_SORTING,
  DRIVERS_LIST_RESOURCE,
  DRIVERS_SORT_FIELD,
  DRIVERS_SORTABLE_IDS,
  DRIVERS_URL_FILTERS,
  TRANSPORT_ACTIVE_STATUSES,
  TRANSPORT_ROLES,
} from "@/services/modules/transport/drivers/drivers-constant";
import { toDriverFilters } from "@/services/modules/transport/drivers/drivers-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { useDriverColumns } from "./driver-columns";
import { DriverFormDialog } from "./driver-form-dialog";

/** Drivers, conductors and attendants, server paginated, searched and filtered. A record is made
 * inactive in its form; none is ever deleted. */
export function DriversTable() {
  const t = useTranslations("transport");
  const [editing, setEditing] = useState<DriverRecord | null>(null);
  const { data: currentUser } = useCurrentUser();
  const canEdit = hasPermission(currentUser, DRIVER_KEYS.update);
  const { options: campuses, campusName } = useCampusOptions();
  const columns = useDriverColumns({ canEdit, campusName, onEdit: setEditing });

  const list = usePagedList<DriverRecord, keyof typeof DRIVERS_URL_FILTERS, DriversQuery>({
    queryModule: TRANSPORT_QUERY_MODULE,
    resource: DRIVERS_LIST_RESOURCE,
    columns,
    urlFilters: DRIVERS_URL_FILTERS,
    sortField: DRIVERS_SORT_FIELD,
    sortableIds: DRIVERS_SORTABLE_IDS,
    defaultSorting: DRIVERS_DEFAULT_SORTING,
    actionsColumnId: TRANSPORT_ACTIONS_COLUMN_ID,
    showActions: canEdit,
    toFilterQuery: (filters) => toDriverFilters(filters, todayIsoDate()),
    fetchPage: Services.drivers.fetchDriverPage,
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
        caption={t("drivers.caption")}
        loadErrorMessage={t("drivers.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("drivers.search")}
              placeholder={t("drivers.searchPlaceholder")}
              clearLabel={t("list.clearSearch")}
            />
            <FilterSelect
              label={t("fields.role")}
              allLabel={t("list.allRoles")}
              value={filters.role}
              onChange={(role) => {
                setFilters({ role });
              }}
              options={TRANSPORT_ROLES.map((id) => ({ id, name: t(TRANSPORT_ROLE_KEYS[id]) }))}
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
              options={[{ id: DRIVER_LICENCE_DUE, name: t("drivers.licenceDue") }]}
            />
          </>
        }
        emptyState={
          <TransportListEmpty
            icon={IdCard}
            isFiltered={isFiltered}
            title={t("drivers.emptyTitle")}
            description={t("drivers.emptyDescription")}
          />
        }
      />
      {editing && (
        <DriverFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          record={editing}
        />
      )}
    </>
  );
}
