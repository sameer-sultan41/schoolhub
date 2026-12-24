"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import {
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";
import { CalendarOff } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { SearchInput } from "@/components/search-input";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FILTER_ALL } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { Services, type LeaveTypeRecord } from "@/services";
import { LEAVE_TYPES_QUERY_MODULE } from "@/services/modules/leave-requests/leave-requests-constant";
import {
  LEAVE_APPLIES_TO,
  LEAVE_TYPES_CONFIG_RESOURCE,
  LEAVE_TYPES_DEFAULT_SORTING,
  LEAVE_TYPES_PAGE_SIZE,
  LEAVE_TYPES_SORT_FIELD,
  LEAVE_TYPES_URL_FILTERS,
} from "@/services/modules/leave-types/leave-types-constant";
import { appliesToFilter } from "@/services/modules/leave-types/leave-types-helper";
import { RemoveConfigDialog } from "@/features/hr/config/shared/remove-config-dialog";
import { useLeaveTypeColumns } from "./leave-type-columns";
import { LeaveTypeFormDialog } from "./leave-type-form-dialog";

/** The leave-type catalogue, searched and filtered by audience, with its edit and remove dialogs. */
export function LeaveTypesTable() {
  const t = useTranslations("hr");
  const [editTarget, setEditTarget] = useState<LeaveTypeRecord | null>(null);
  const [removeTarget, setRemoveTarget] = useState<LeaveTypeRecord | null>(null);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "hr.leave-type.update");
  const canDelete = hasPermission(currentUser, "hr.leave-type.delete");

  const handleEdit = useCallback((record: LeaveTypeRecord) => {
    setEditTarget(record);
  }, []);
  const handleRemove = useCallback((record: LeaveTypeRecord) => {
    setRemoveTarget(record);
  }, []);
  const columns = useLeaveTypeColumns(canUpdate, canDelete, handleEdit, handleRemove);

  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: LEAVE_TYPES_QUERY_MODULE,
    listResource: LEAVE_TYPES_CONFIG_RESOURCE,
    urlFilters: LEAVE_TYPES_URL_FILTERS,
    sortField: LEAVE_TYPES_SORT_FIELD,
    defaultSorting: LEAVE_TYPES_DEFAULT_SORTING,
    pageSize: LEAVE_TYPES_PAGE_SIZE,
    fetchPage: ({ cursor, pageSize, ordering, search, filters }) =>
      Services.leaveTypes.fetchLeaveTypePage({
        cursor,
        pageSize,
        ordering,
        search,
        appliesTo: appliesToFilter(filters.appliesTo),
      }),
  });
  const { filters, setFilters } = state;

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("leaveTypes.list.caption")}
        paginationLabel={t("leaveTypes.list.pagination")}
        loadErrorMessage={t("leaveTypes.list.loadError")}
        filters={
          <>
            <SearchInput
              value={state.searchInput}
              onChange={state.setSearchInput}
              ariaLabel={t("config.search")}
              placeholder={t("leaveTypes.list.searchPlaceholder")}
              clearLabel={t("config.clearSearch")}
            />
            <Select
              value={filters.appliesTo}
              onValueChange={(appliesTo) => {
                setFilters({ appliesTo });
              }}
            >
              <SelectTrigger
                className="w-full sm:w-40"
                aria-label={t("leaveTypes.fields.appliesTo")}
              >
                <SelectValue placeholder={t("leaveTypes.fields.appliesTo")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FILTER_ALL}>{t("config.all")}</SelectItem>
                {LEAVE_APPLIES_TO.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`leaveTypes.appliesTo.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        emptyState={
          <EmptyState
            icon={CalendarOff}
            title={t(hasActiveFilter ? "config.noMatches" : "leaveTypes.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "config.noMatchesDescription" : "leaveTypes.list.emptyDescription",
            )}
          />
        }
      />
      {editTarget && (
        <LeaveTypeFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          record={editTarget}
        />
      )}
      {removeTarget && (
        <RemoveConfigDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
          name={removeTarget.name}
          queryModule={LEAVE_TYPES_QUERY_MODULE}
          remove={() => Services.leaveTypes.deleteLeaveType(removeTarget.id)}
        />
      )}
    </>
  );
}
