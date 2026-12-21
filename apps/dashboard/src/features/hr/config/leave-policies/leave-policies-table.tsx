"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ScrollText } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { SearchInput } from "@/components/search-input";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { Services, type LeavePolicyRecord } from "@/services";
import {
  LEAVE_POLICIES_DEFAULT_SORTING,
  LEAVE_POLICIES_LIST_RESOURCE,
  LEAVE_POLICIES_PAGE_SIZE,
  LEAVE_POLICIES_QUERY_MODULE,
  LEAVE_POLICIES_SORT_FIELD,
  LEAVE_POLICIES_URL_FILTERS,
} from "@/services/modules/leave-policies/leave-policies-constant";
import { LeaveTypeFilter } from "@/features/hr/config/shared/leave-type-filter";
import { useLeavePolicyColumns } from "./leave-policy-columns";
import { LeavePolicyFormDialog } from "./leave-policy-form-dialog";

/** The leave policies, searched and filtered by type, with the edit dialog. Policies are never
 * deleted: one is ended by its `effective_to` or switched off. */
export function LeavePoliciesTable() {
  const t = useTranslations("hr");
  const [editTarget, setEditTarget] = useState<LeavePolicyRecord | null>(null);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "hr.leave-policy.update");
  const handleEdit = useCallback((record: LeavePolicyRecord) => {
    setEditTarget(record);
  }, []);
  const columns = useLeavePolicyColumns(canUpdate, handleEdit);

  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: LEAVE_POLICIES_QUERY_MODULE,
    listResource: LEAVE_POLICIES_LIST_RESOURCE,
    urlFilters: LEAVE_POLICIES_URL_FILTERS,
    sortField: LEAVE_POLICIES_SORT_FIELD,
    defaultSorting: LEAVE_POLICIES_DEFAULT_SORTING,
    pageSize: LEAVE_POLICIES_PAGE_SIZE,
    fetchPage: ({ cursor, pageSize, ordering, search, filters }) =>
      Services.leavePolicies.fetchLeavePolicyPage({
        cursor,
        pageSize,
        ordering,
        search,
        leaveTypeId: filters.leaveType,
      }),
  });

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("leavePolicies.list.caption")}
        paginationLabel={t("leavePolicies.list.pagination")}
        loadErrorMessage={t("leavePolicies.list.loadError")}
        filters={
          <>
            <SearchInput
              value={state.searchInput}
              onChange={state.setSearchInput}
              ariaLabel={t("config.search")}
              placeholder={t("leavePolicies.list.searchPlaceholder")}
              clearLabel={t("config.clearSearch")}
            />
            <LeaveTypeFilter
              value={state.filters.leaveType}
              onChange={(leaveType) => {
                state.setFilters({ leaveType });
              }}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={ScrollText}
            title={t(hasActiveFilter ? "config.noMatches" : "leavePolicies.list.emptyTitle")}
            description={t(
              hasActiveFilter
                ? "config.noMatchesDescription"
                : "leavePolicies.list.emptyDescription",
            )}
          />
        }
      />
      {editTarget && (
        <LeavePolicyFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          record={editTarget}
        />
      )}
    </>
  );
}
