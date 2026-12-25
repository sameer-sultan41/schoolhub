"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Gavel } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import {
  FINE_STATUS_LABEL_KEY,
  FINE_TYPE_LABEL_KEY,
} from "@/features/library/shared/circulation-labels";
import { ClearMemberFilter } from "@/features/library/shared/clear-member-filter";
import { refusalMessage } from "@/features/library/shared/refusal-message";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { filterToPick, pickToFilter } from "@/lib/filter-values";
import { Services, type LibraryFinesQuery, type StaffLibraryFineRecord } from "@/services";
import {
  LIBRARY_FINE_STATUSES,
  LIBRARY_FINE_TYPES,
  LIBRARY_FINE_WAIVE_FIELDS,
  LIBRARY_FINE_WAIVE_REASON_MAX,
  LIBRARY_FINES_ACTIONS_COLUMN_ID,
  LIBRARY_FINES_DEFAULT_SORTING,
  LIBRARY_FINES_RESOURCE,
  LIBRARY_FINES_SORT_FIELD,
  LIBRARY_FINES_SORTABLE_IDS,
  LIBRARY_FINES_URL_FILTERS,
} from "@/services/modules/library/fines/library-fines-constant";
import {
  parseLibraryFineStatus,
  parseLibraryFineType,
} from "@/services/modules/library/fines/library-fines-helper";
import { isPositiveAmount } from "@/services/modules/library/settings/library-settings-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useFineColumns } from "./fine-columns";
import { FineAmountDialog } from "./fine-amount-dialog";
import { PostFineDialog } from "./post-fine-dialog";

type FineAction = "edit" | "post" | "waive";

function toFilterQuery(filters: { status: string; type: string; member: string }) {
  return {
    status: parseLibraryFineStatus(filters.status),
    fineType: parseLibraryFineType(filters.type),
    memberId: filters.member || undefined,
  };
}

/** The library fines, server paginated and sorted, with the view state in the URL. Each dialog is
 * mounted only while open. */
export function FinesTable() {
  const t = useTranslations("library");
  const [open, setOpen] = useState<{ action: FineAction; fine: StaffLibraryFineRecord } | null>(
    null,
  );
  const { userId, canEditFines, canPostFines, canWaiveFines } = useCirculationPermissions();

  const handleEdit = useCallback((fine: StaffLibraryFineRecord) => {
    setOpen({ action: "edit", fine });
  }, []);
  const handlePost = useCallback((fine: StaffLibraryFineRecord) => {
    setOpen({ action: "post", fine });
  }, []);
  const handleWaive = useCallback((fine: StaffLibraryFineRecord) => {
    setOpen({ action: "waive", fine });
  }, []);
  const columns = useFineColumns({
    viewerId: userId,
    canEdit: canEditFines,
    canPost: canPostFines,
    canWaive: canWaiveFines,
    onEdit: handleEdit,
    onPost: handlePost,
    onWaive: handleWaive,
  });

  const list = usePagedList<
    StaffLibraryFineRecord,
    "status" | "type" | "member",
    LibraryFinesQuery
  >({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: LIBRARY_FINES_RESOURCE,
    columns,
    urlFilters: LIBRARY_FINES_URL_FILTERS,
    sortField: LIBRARY_FINES_SORT_FIELD,
    sortableIds: LIBRARY_FINES_SORTABLE_IDS,
    defaultSorting: LIBRARY_FINES_DEFAULT_SORTING,
    actionsColumnId: LIBRARY_FINES_ACTIONS_COLUMN_ID,
    showActions: canEditFines || canPostFines || canWaiveFines,
    toFilterQuery,
    fetchPage: Services.libraryFines.fetchStaffFinePage,
  });
  const { status, type, member } = list.filters;
  const hasActiveFilter = status !== FILTER_ALL || type !== FILTER_ALL || member !== "";

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) setOpen(null);
  }

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("fines.list.caption")}
        loadErrorMessage={t("fines.list.loadError")}
        filters={
          <>
            <FilterSelect
              label={t("fines.filters.status")}
              allLabel={t("fines.filters.anyStatus")}
              value={filterToPick(status)}
              onChange={(value) => {
                list.setFilters({ status: pickToFilter(value) });
              }}
              options={LIBRARY_FINE_STATUSES.map((value) => ({
                id: value,
                name: enumLabel(t, FINE_STATUS_LABEL_KEY, value),
              }))}
            />
            <FilterSelect
              label={t("fines.filters.type")}
              allLabel={t("fines.filters.anyType")}
              value={filterToPick(type)}
              onChange={(value) => {
                list.setFilters({ type: pickToFilter(value) });
              }}
              options={LIBRARY_FINE_TYPES.map((value) => ({
                id: value,
                name: enumLabel(t, FINE_TYPE_LABEL_KEY, value),
              }))}
            />
            {member && (
              <ClearMemberFilter
                onClear={() => {
                  list.setFilters({ member: "" });
                }}
              />
            )}
          </>
        }
        emptyState={
          <EmptyState
            icon={Gavel}
            title={t(hasActiveFilter ? "list.noMatches" : "fines.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "fines.list.emptyDescription",
            )}
          />
        }
      />
      {open?.action === "edit" && (
        <FineAmountDialog
          title={t("fines.edit.title", { name: open.fine.member_name })}
          description={t("fines.edit.description")}
          amount={isPositiveAmount(open.fine.amount) ? open.fine.amount : ""}
          submitLabel={t("fines.edit.submit")}
          save={(amount) => Services.libraryFines.updateFineAmount(open.fine.id, amount)}
          onOpenChange={handleOpenChange}
        />
      )}
      {open?.action === "post" && (
        <PostFineDialog fine={open.fine} onOpenChange={handleOpenChange} />
      )}
      {open?.action === "waive" && (
        <ReasonDialog
          open
          onOpenChange={handleOpenChange}
          title={t("fines.waive.title", { name: open.fine.member_name })}
          intro={t("fines.waive.description")}
          reasonLabel={t("fines.waive.reason")}
          reasonMax={LIBRARY_FINE_WAIVE_REASON_MAX}
          submitLabel={t("fines.actions.waive")}
          doneMessage={t("fines.waive.done")}
          queryModule={LIBRARY_QUERY_MODULE}
          action={(reason) => Services.libraryFines.waiveFine(open.fine.id, reason)}
          knownFields={LIBRARY_FINE_WAIVE_FIELDS}
          describeError={refusalMessage}
        />
      )}
    </>
  );
}
