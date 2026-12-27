"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { BadgeCheck } from "lucide-react";

import { SearchInput } from "@/components/search-input";
import { DESIGNATION_KEYS } from "@/features/school/school-permissions";
import { RemoveRecordDialog } from "@/features/school/shared/remove-record-dialog";
import { PagedGridCard } from "@/components/paged-grid-card";
import { StructureStatusFilter } from "@/features/school/shared/structure-status";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import { Services, type DesignationPageQuery, type DesignationRecord } from "@/services";
import {
  DESIGNATION_DEFAULT_SORTING,
  DESIGNATION_PAGE_RESOURCE,
  DESIGNATION_SORT_FIELD,
  DESIGNATION_SORTABLE_IDS,
  DESIGNATION_URL_FILTERS,
} from "@/services/modules/designations/designations-constant";
import {
  STRUCTURE_ACTIONS_COLUMN_ID,
  STRUCTURE_STATUS,
} from "@/services/modules/school-organization/school-organization-constant";
import { structureStatusToIsActive } from "@/services/modules/school-organization/school-organization-helper";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";
import { useDesignationColumns } from "./designation-columns";
import { DesignationFormDialog } from "./designation-form-dialog";
import { useInvalidateDesignations } from "./use-invalidate-designations";

function toFilterQuery(filters: { status: string }) {
  return { isActive: structureStatusToIsActive(filters.status) };
}

/** The school's designations, server paginated, sorted and searched, with their edit and remove
 * dialogs. The view state lives in the URL. */
export function DesignationsTable() {
  const t = useTranslations("school");
  const [editTarget, setEditTarget] = useState<DesignationRecord | null>(null);
  const [removeTarget, setRemoveTarget] = useState<DesignationRecord | null>(null);

  const invalidate = useInvalidateDesignations();
  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, DESIGNATION_KEYS.update);
  const canDelete = hasPermission(currentUser, DESIGNATION_KEYS.delete);

  const handleEdit = useCallback((record: DesignationRecord) => {
    setEditTarget(record);
  }, []);
  const handleRemove = useCallback((record: DesignationRecord) => {
    setRemoveTarget(record);
  }, []);
  const columns = useDesignationColumns(canUpdate, canDelete, handleEdit, handleRemove);

  const list = usePagedList<
    DesignationRecord,
    keyof typeof DESIGNATION_URL_FILTERS,
    DesignationPageQuery
  >({
    queryModule: STAFF_QUERY_MODULE,
    resource: DESIGNATION_PAGE_RESOURCE,
    columns,
    urlFilters: DESIGNATION_URL_FILTERS,
    sortField: DESIGNATION_SORT_FIELD,
    sortableIds: DESIGNATION_SORTABLE_IDS,
    defaultSorting: DESIGNATION_DEFAULT_SORTING,
    actionsColumnId: STRUCTURE_ACTIONS_COLUMN_ID,
    showActions: canUpdate || canDelete,
    toFilterQuery,
    fetchPage: Services.designations.fetchDesignationPage,
  });
  const hasActiveFilter = list.search !== "" || list.filters.status !== STRUCTURE_STATUS.all;

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("designations.list.caption")}
        loadErrorMessage={t("designations.list.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("filters.search")}
              placeholder={t("designations.list.searchPlaceholder")}
              clearLabel={t("filters.clearSearch")}
            />
            <StructureStatusFilter
              value={list.filters.status}
              onChange={(status) => {
                list.setFilters({ status });
              }}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={BadgeCheck}
            title={t(hasActiveFilter ? "list.noMatches" : "designations.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "designations.list.emptyDescription",
            )}
          />
        }
      />
      {editTarget && (
        <DesignationFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          record={editTarget}
        />
      )}
      {removeTarget && (
        <RemoveRecordDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
          name={removeTarget.name}
          remove={() => Services.designations.deleteDesignation(removeTarget.id)}
          onRemoved={invalidate}
        />
      )}
    </>
  );
}
