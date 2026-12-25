"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { IdCard } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import {
  MEMBER_STATUS_LABEL_KEY,
  MEMBER_TYPE_LABEL_KEY,
} from "@/features/library/shared/circulation-labels";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { filterToPick, pickToFilter } from "@/lib/filter-values";
import { Services, type LibraryMemberQuery, type LibraryMemberRecord } from "@/services";
import {
  MEMBER_STATUSES,
  MEMBER_TYPES,
  MEMBERS_ACTIONS_COLUMN_ID,
  MEMBERS_DEFAULT_SORTING,
  MEMBERS_RESOURCE,
  MEMBERS_SORT_FIELD,
  MEMBERS_SORTABLE_IDS,
  MEMBERS_URL_FILTERS,
} from "@/services/modules/library/members/members-constant";
import {
  parseMemberStatus,
  parseMemberType,
} from "@/services/modules/library/members/members-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useMemberColumns } from "./member-columns";
import { MemberLimitsDialog } from "./member-limits-dialog";
import { MemberStatusDialog } from "./member-status-dialog";

function toFilterQuery(filters: { type: string; status: string }) {
  return { memberType: parseMemberType(filters.type), status: parseMemberStatus(filters.status) };
}

/** The library members, server paginated, sorted and searched, with the view state in the URL.
 * Each dialog is mounted only while open. */
export function MembersTable() {
  const t = useTranslations("library");
  const [editTarget, setEditTarget] = useState<LibraryMemberRecord | null>(null);
  const [statusTarget, setStatusTarget] = useState<LibraryMemberRecord | null>(null);
  const { canUpdateMembers, canReadLoans, canReadFines } = useCirculationPermissions();

  const handleEdit = useCallback((member: LibraryMemberRecord) => {
    setEditTarget(member);
  }, []);
  const handleChangeStatus = useCallback((member: LibraryMemberRecord) => {
    setStatusTarget(member);
  }, []);
  const columns = useMemberColumns({
    canUpdate: canUpdateMembers,
    canReadLoans,
    canReadFines,
    onEdit: handleEdit,
    onChangeStatus: handleChangeStatus,
  });

  const list = usePagedList<LibraryMemberRecord, "type" | "status", LibraryMemberQuery>({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: MEMBERS_RESOURCE,
    columns,
    urlFilters: MEMBERS_URL_FILTERS,
    sortField: MEMBERS_SORT_FIELD,
    sortableIds: MEMBERS_SORTABLE_IDS,
    defaultSorting: MEMBERS_DEFAULT_SORTING,
    actionsColumnId: MEMBERS_ACTIONS_COLUMN_ID,
    showActions: canUpdateMembers || canReadLoans || canReadFines,
    toFilterQuery,
    fetchPage: Services.libraryMembers.fetchMemberPage,
  });
  const { type, status } = list.filters;
  const hasActiveFilter = list.search !== "" || type !== FILTER_ALL || status !== FILTER_ALL;

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("members.list.caption")}
        loadErrorMessage={t("members.list.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("filters.search")}
              placeholder={t("members.list.searchPlaceholder")}
              clearLabel={t("filters.clearSearch")}
            />
            <FilterSelect
              label={t("members.filters.type")}
              allLabel={t("members.filters.anyType")}
              value={filterToPick(type)}
              onChange={(value) => {
                list.setFilters({ type: pickToFilter(value) });
              }}
              options={MEMBER_TYPES.map((value) => ({
                id: value,
                name: enumLabel(t, MEMBER_TYPE_LABEL_KEY, value),
              }))}
            />
            <FilterSelect
              label={t("members.filters.status")}
              allLabel={t("members.filters.anyStatus")}
              value={filterToPick(status)}
              onChange={(value) => {
                list.setFilters({ status: pickToFilter(value) });
              }}
              options={MEMBER_STATUSES.map((value) => ({
                id: value,
                name: enumLabel(t, MEMBER_STATUS_LABEL_KEY, value),
              }))}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={IdCard}
            title={t(hasActiveFilter ? "list.noMatches" : "members.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "members.list.emptyDescription",
            )}
          />
        }
      />
      {editTarget && (
        <MemberLimitsDialog
          member={editTarget}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
        />
      )}
      {statusTarget && (
        <MemberStatusDialog
          member={statusTarget}
          onOpenChange={(open) => {
            if (!open) setStatusTarget(null);
          }}
        />
      )}
    </>
  );
}
