"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ScrollText } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import { Services, type LeavePolicyPageQuery, type LeavePolicyRecord } from "@/services";
import {
  LEAVE_POLICIES_ACTIONS_COLUMN_ID,
  LEAVE_POLICIES_DEFAULT_SORTING,
  LEAVE_POLICIES_LIST_RESOURCE,
  LEAVE_POLICIES_QUERY_MODULE,
  LEAVE_POLICIES_SORT_FIELD,
  LEAVE_POLICIES_SORTABLE_IDS,
  LEAVE_POLICIES_URL_FILTERS,
} from "@/services/modules/leave-policies/leave-policies-constant";
import { LeaveTypeFilter } from "@/features/hr/config/shared/leave-type-filter";
import { useLeavePolicyColumns } from "./leave-policy-columns";
import { LeavePolicyFormDialog } from "./leave-policy-form-dialog";

function toFilterQuery(filters: { leaveType: string }) {
  return { leaveTypeId: filters.leaveType };
}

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

  // Page-numbered: `LeavePolicyViewSet.pagination_class` is `PageNumberPagination`.
  const list = usePagedList<LeavePolicyRecord, "leaveType", LeavePolicyPageQuery>({
    queryModule: LEAVE_POLICIES_QUERY_MODULE,
    resource: LEAVE_POLICIES_LIST_RESOURCE,
    columns,
    urlFilters: LEAVE_POLICIES_URL_FILTERS,
    sortField: LEAVE_POLICIES_SORT_FIELD,
    sortableIds: LEAVE_POLICIES_SORTABLE_IDS,
    defaultSorting: LEAVE_POLICIES_DEFAULT_SORTING,
    actionsColumnId: LEAVE_POLICIES_ACTIONS_COLUMN_ID,
    showActions: canUpdate,
    toFilterQuery,
    fetchPage: Services.leavePolicies.fetchLeavePolicyPage,
  });
  const hasActiveFilter = list.search !== "" || list.filters.leaveType !== "";

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("leavePolicies.list.caption")}
        loadErrorMessage={t("leavePolicies.list.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("config.search")}
              placeholder={t("leavePolicies.list.searchPlaceholder")}
              clearLabel={t("config.clearSearch")}
            />
            <LeaveTypeFilter
              value={list.filters.leaveType}
              onChange={(leaveType) => {
                list.setFilters({ leaveType });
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
