"use client";

import { useCallback, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BadgePercent } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import { useCurrentUser } from "@/hooks/use-current-user";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import { Services, type DiscountRecord } from "@/services";
import {
  DISCOUNT_REASON_MAX,
  DISCOUNT_REVOKE_ERROR_FIELDS,
  DISCOUNT_STATUSES,
  DISCOUNTS_DEFAULT_SORTING,
  DISCOUNTS_LIST_RESOURCE,
  DISCOUNTS_PAGE_SIZE,
  DISCOUNTS_QUERY_MODULE,
  DISCOUNTS_SORT_FIELD,
  DISCOUNTS_URL_FILTERS,
} from "@/services/modules/discounts/discounts-constant";
import { discountStatusFilter } from "@/services/modules/discounts/discounts-helper";
import { FeesTabHeader } from "@/features/fees/shared/fees-tab-header";
import { DISCOUNT_STATUS_LABEL_KEY } from "@/features/fees/shared/grant-labels";
import type { GrantDecision } from "@/features/fees/shared/grant-decision";
import { LookedUpName, NameLookupProvider } from "@/features/fees/shared/name-lookup";
import { ReasonDialog } from "@/components/reason-dialog";
import { useDiscountColumns } from "./discount-columns";
import { DiscountFormDialog } from "./discount-form-dialog";
import { GrantDecisionDialog } from "./grant-decision-dialog";
import { discountValidityText, grantValueText, optionalText } from "./grant-facts";
import { GrantsListCard } from "./grants-list-card";
import { useGrantList } from "./use-grant-list";
import { useGrantReferences } from "./use-grant-references";

/**
 * The Discounts tab of `/fees/grants`, read with `fees.discount.view`. Grant follows
 * `fees.discount.create` and needs the student and session pickers' reads too (L59); Revoke
 * follows `fees.discount.waive` and shows only on an active discount; Approve and Reject follow
 * `fees.discount.approve`, on a pending discount someone else added. Each dialog is mounted only
 * while open.
 */
export function DiscountsTab() {
  const t = useTranslations("fees");
  const locale = useLocale();
  const [creating, setCreating] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<DiscountRecord | null>(null);
  const [decideTarget, setDecideTarget] = useState<{
    record: DiscountRecord;
    decision: GrantDecision;
  } | null>(null);

  const { data: user } = useCurrentUser();
  const references = useGrantReferences();
  const canCreate =
    hasPermission(user, "fees.discount.create") &&
    references.canPickStudent &&
    references.canReadSessions;
  const canRevoke = hasPermission(user, "fees.discount.waive");

  const handleRevoke = useCallback((record: DiscountRecord) => {
    setRevokeTarget(record);
  }, []);
  const handleDecide = useCallback((record: DiscountRecord, decision: GrantDecision) => {
    setDecideTarget({ record, decision });
  }, []);
  const columns = useDiscountColumns({
    canRevoke,
    onRevoke: handleRevoke,
    canApprove: hasPermission(user, "fees.discount.approve"),
    currentUserId: user?.id,
    onDecide: handleDecide,
  });

  const { list, table, state, hasActiveFilter } = useGrantList({
    columns,
    queryModule: DISCOUNTS_QUERY_MODULE,
    listResource: DISCOUNTS_LIST_RESOURCE,
    urlFilters: DISCOUNTS_URL_FILTERS,
    sortField: DISCOUNTS_SORT_FIELD,
    defaultSorting: DISCOUNTS_DEFAULT_SORTING,
    pageSize: DISCOUNTS_PAGE_SIZE,
    fetchPage: ({ status, ...params }) =>
      Services.discounts.listDiscounts({ ...params, status: discountStatusFilter(status) }),
  });

  const discountFacts = (record: DiscountRecord) => [
    { label: t("grants.discounts.columns.student"), value: record.student_name },
    {
      label: t("grants.discounts.columns.value"),
      value: grantValueText(locale, record.discount_type, record.value),
    },
    {
      label: t("grants.discounts.columns.head"),
      value: record.fee_head ? (
        <LookedUpName kind="heads" id={record.fee_head} fallback={EMPTY_VALUE} />
      ) : (
        t("grants.discounts.allHeads")
      ),
    },
    {
      label: t("grants.discounts.columns.session"),
      value: <LookedUpName kind="sessions" id={record.academic_session} fallback={EMPTY_VALUE} />,
    },
    {
      label: t("grants.discounts.columns.validity"),
      value: discountValidityText(t, locale, record),
    },
    { label: t("grants.decision.asked"), value: optionalText(record.reason) },
  ];

  return (
    <NameLookupProvider value={references.lookups}>
      <FeesTabHeader
        createLabel={t("grants.discounts.actions.create")}
        onCreate={
          canCreate
            ? () => {
                setCreating(true);
              }
            : undefined
        }
      />
      <GrantsListCard
        list={list}
        table={table}
        scope="discounts"
        icon={BadgePercent}
        hasActiveFilter={hasActiveFilter}
        searchInput={state.searchInput}
        onSearchInputChange={state.setSearchInput}
        status={state.filters.status}
        onStatusChange={(status) => {
          state.setFilters({ status });
        }}
        statusOptions={DISCOUNT_STATUSES.map((status) => ({
          id: status,
          name: enumLabel(t, DISCOUNT_STATUS_LABEL_KEY, status),
        }))}
        student={state.filters.student}
        onClearStudent={() => {
          state.setFilters({ student: "" });
        }}
      />
      {creating && (
        <DiscountFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setCreating(false);
          }}
        />
      )}
      {decideTarget && (
        <GrantDecisionDialog
          decision={decideTarget.decision}
          name={decideTarget.record.name}
          studentName={decideTarget.record.student_name}
          facts={discountFacts(decideTarget.record)}
          queryModule={DISCOUNTS_QUERY_MODULE}
          approve={() =>
            Services.discounts.approveDiscount(
              decideTarget.record.id,
              decideTarget.record.updated_at,
            )
          }
          reject={(reason) =>
            Services.discounts.rejectDiscount(
              decideTarget.record.id,
              decideTarget.record.updated_at,
              reason,
            )
          }
          onClose={() => {
            setDecideTarget(null);
          }}
        />
      )}
      {revokeTarget && (
        <ReasonDialog
          open
          onOpenChange={(open) => {
            if (!open) setRevokeTarget(null);
          }}
          title={t("grants.discounts.revoke.title", { name: revokeTarget.name })}
          intro={t("grants.discounts.revoke.intro")}
          reasonLabel={t("grants.discounts.revoke.reason")}
          reasonMax={DISCOUNT_REASON_MAX}
          submitLabel={t("grants.discounts.revoke.submit")}
          doneMessage={t("grants.discounts.revoke.done", { name: revokeTarget.name })}
          queryModule={DISCOUNTS_QUERY_MODULE}
          action={(reason) => Services.discounts.revokeDiscount(revokeTarget.id, reason)}
          knownFields={DISCOUNT_REVOKE_ERROR_FIELDS}
        />
      )}
    </NameLookupProvider>
  );
}
