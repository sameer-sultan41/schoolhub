"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ReceiptText } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { CHARGE_STATUS_LABEL_KEY } from "@/features/fees/shared/charge-labels";
import { FeesTabHeader } from "@/features/fees/shared/fees-tab-header";
import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import { Services, type StudentChargeRecord } from "@/services";
import {
  CHARGE_WAIVE_ERROR_FIELDS,
  CHARGE_WAIVE_REASON_MAX,
  STUDENT_CHARGE_STATUSES,
  STUDENT_CHARGES_DEFAULT_SORTING,
  STUDENT_CHARGES_LIST_RESOURCE,
  STUDENT_CHARGES_PAGE_SIZE,
  STUDENT_CHARGES_QUERY_MODULE,
  STUDENT_CHARGES_SORT_FIELD,
  STUDENT_CHARGES_URL_FILTERS,
} from "@/services/modules/student-charges/student-charges-constant";
import { chargeStatusFilter } from "@/services/modules/student-charges/student-charges-helper";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { BillChargesDialog } from "./bill-charges-dialog";
import { useChargeColumns } from "./charge-columns";

/**
 * `/fees/charges`: what other modules charge students, opening on what is not billed yet. Waive
 * and Bill now each follow their own key and show on a pending charge. Bill now above the list is
 * for a student with no row, whose months the server charges as it bills them; it needs the reads
 * its student and session pickers make.
 */
export function ChargesHome() {
  const t = useTranslations("fees");
  const { data: user } = useCurrentUser();
  // `null`: Bill now for a student to be picked.
  const [billing, setBilling] = useState<StudentChargeRecord | null | undefined>(undefined);
  const [waiving, setWaiving] = useState<StudentChargeRecord | null>(null);
  // Transport's reconciliation report says what each month's charge came to.
  const invalidateTransport = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const canBill = hasPermission(user, "fees.invoice.create");
  const canPick =
    hasPermission(user, "students.student.view") &&
    hasPermission(user, "school.academic-session.view");

  const onBill = useCallback((charge: StudentChargeRecord) => {
    setBilling(charge);
  }, []);
  const onWaive = useCallback((charge: StudentChargeRecord) => {
    setWaiving(charge);
  }, []);
  const columns = useChargeColumns({
    canBill,
    canWaive: hasPermission(user, "fees.charge.waive"),
    onBill,
    onWaive,
  });

  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: STUDENT_CHARGES_QUERY_MODULE,
    listResource: STUDENT_CHARGES_LIST_RESOURCE,
    urlFilters: STUDENT_CHARGES_URL_FILTERS,
    sortField: STUDENT_CHARGES_SORT_FIELD,
    defaultSorting: STUDENT_CHARGES_DEFAULT_SORTING,
    pageSize: STUDENT_CHARGES_PAGE_SIZE,
    fetchPage: ({ filters, search, ...params }) =>
      Services.studentCharges.listStudentCharges({
        ...params,
        search: search || undefined,
        status: chargeStatusFilter(filters.status),
      }),
  });
  const { status } = state.filters;

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("charges.title")} description={t("charges.summary")} />
      </Toolbar>
      <FeesTabHeader
        createLabel={t("charges.bill.action")}
        onCreate={
          canBill && canPick
            ? () => {
                setBilling(null);
              }
            : undefined
        }
      />
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("charges.title")}
        paginationLabel={t("charges.list.pagination")}
        loadErrorMessage={t("charges.list.loadError")}
        filters={
          <>
            <SearchInput
              value={state.searchInput}
              onChange={state.setSearchInput}
              ariaLabel={t("charges.list.search")}
              placeholder={t("charges.list.searchPlaceholder")}
              clearLabel={t("charges.list.clearSearch")}
            />
            <FilterSelect
              label={t("charges.columns.status")}
              allLabel={t("charges.list.allStatuses")}
              value={status === FILTER_ALL ? "" : status}
              onChange={(pick) => {
                state.setFilters({ status: pick === "" ? FILTER_ALL : pick });
              }}
              options={STUDENT_CHARGE_STATUSES.map((id) => ({
                id,
                name: enumLabel(t, CHARGE_STATUS_LABEL_KEY, id),
              }))}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={ReceiptText}
            title={t(hasActiveFilter ? "charges.list.noMatches" : "charges.list.emptyTitle")}
            description={t(
              hasActiveFilter
                ? "charges.list.noMatchesDescription"
                : "charges.list.emptyDescription",
            )}
          />
        }
      />
      {billing !== undefined && (
        <BillChargesDialog
          charge={billing}
          onOpenChange={(open) => {
            if (!open) setBilling(undefined);
          }}
        />
      )}
      {waiving && (
        <ReasonDialog
          open
          onOpenChange={(open) => {
            if (!open) setWaiving(null);
          }}
          title={t("charges.waive.title", { name: waiving.student_name })}
          intro={t("charges.waive.intro", { charge: waiving.description })}
          reasonLabel={t("charges.waive.reason")}
          reasonMax={CHARGE_WAIVE_REASON_MAX}
          submitLabel={t("charges.waive.submit")}
          doneMessage={t("charges.waive.done")}
          queryModule={STUDENT_CHARGES_QUERY_MODULE}
          action={(reason) => Services.studentCharges.waiveStudentCharge(waiving.id, reason)}
          onDone={invalidateTransport}
          knownFields={CHARGE_WAIVE_ERROR_FIELDS}
        />
      )}
    </>
  );
}
