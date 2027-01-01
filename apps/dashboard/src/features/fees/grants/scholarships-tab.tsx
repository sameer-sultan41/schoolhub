"use client";

import { useCallback, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { GraduationCap } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import { useCurrentUser } from "@/hooks/use-current-user";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import { Services, type ScholarshipMove, type ScholarshipRecord } from "@/services";
import {
  SCHOLARSHIP_STATUSES,
  SCHOLARSHIPS_DEFAULT_SORTING,
  SCHOLARSHIPS_LIST_RESOURCE,
  SCHOLARSHIPS_PAGE_SIZE,
  SCHOLARSHIPS_QUERY_MODULE,
  SCHOLARSHIPS_SORT_FIELD,
  SCHOLARSHIPS_URL_FILTERS,
} from "@/services/modules/scholarships/scholarships-constant";
import { scholarshipStatusFilter } from "@/services/modules/scholarships/scholarships-helper";
import { FeesTabHeader } from "@/features/fees/shared/fees-tab-header";
import { SCHOLARSHIP_STATUS_LABEL_KEY } from "@/features/fees/shared/grant-labels";
import type { GrantDecision } from "@/features/fees/shared/grant-decision";
import { LookedUpName, NameLookupProvider } from "@/features/fees/shared/name-lookup";
import { GrantDecisionDialog } from "./grant-decision-dialog";
import { grantValueText, optionalText } from "./grant-facts";
import { GrantsListCard } from "./grants-list-card";
import { ScholarshipFormDialog } from "./scholarship-form-dialog";
import { ScholarshipStatusDialog } from "./scholarship-status-dialog";
import { useScholarshipColumns } from "./scholarship-columns";
import { useGrantList } from "./use-grant-list";
import { useGrantReferences } from "./use-grant-references";

type MoveTarget = { scholarship: ScholarshipRecord; to: ScholarshipMove };

/**
 * The Scholarships tab of `/fees/grants`, read with `fees.discount.view`. Add and every status
 * move follow `fees.scholarship.create`; Add also needs the student and session pickers' reads
 * (L59), a status move needs no picker. A row offers only the moves the server's lifecycle table
 * allows. Approve and Reject follow `fees.discount.approve`, on an applied award someone else
 * added. Each dialog is mounted only while open.
 */
export function ScholarshipsTab() {
  const t = useTranslations("fees");
  const locale = useLocale();
  const [creating, setCreating] = useState(false);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [decideTarget, setDecideTarget] = useState<{
    record: ScholarshipRecord;
    decision: GrantDecision;
  } | null>(null);

  const { data: user } = useCurrentUser();
  const references = useGrantReferences();
  const canChangeStatus = hasPermission(user, "fees.scholarship.create");
  const canCreate = canChangeStatus && references.canPickStudent && references.canReadSessions;

  const handleMove = useCallback((scholarship: ScholarshipRecord, to: ScholarshipMove) => {
    setMoveTarget({ scholarship, to });
  }, []);
  const handleDecide = useCallback((record: ScholarshipRecord, decision: GrantDecision) => {
    setDecideTarget({ record, decision });
  }, []);
  const columns = useScholarshipColumns({
    canChangeStatus,
    onMove: handleMove,
    canApprove: hasPermission(user, "fees.discount.approve"),
    currentUserId: user?.id,
    onDecide: handleDecide,
  });

  const { list, table, state, hasActiveFilter } = useGrantList({
    columns,
    queryModule: SCHOLARSHIPS_QUERY_MODULE,
    listResource: SCHOLARSHIPS_LIST_RESOURCE,
    urlFilters: SCHOLARSHIPS_URL_FILTERS,
    sortField: SCHOLARSHIPS_SORT_FIELD,
    defaultSorting: SCHOLARSHIPS_DEFAULT_SORTING,
    pageSize: SCHOLARSHIPS_PAGE_SIZE,
    fetchPage: ({ status, ...params }) =>
      Services.scholarships.listScholarships({
        ...params,
        status: scholarshipStatusFilter(status),
      }),
  });

  const awardFacts = (record: ScholarshipRecord) => [
    { label: t("grants.scholarships.columns.student"), value: record.student_name },
    {
      label: t("grants.scholarships.columns.value"),
      value: grantValueText(locale, record.coverage_type, record.value),
    },
    {
      label: t("grants.scholarships.columns.session"),
      value: <LookedUpName kind="sessions" id={record.academic_session} fallback={EMPTY_VALUE} />,
    },
    { label: t("grants.scholarships.columns.sponsor"), value: optionalText(record.sponsor) },
    { label: t("grants.decision.asked"), value: optionalText(record.notes) },
  ];

  return (
    <NameLookupProvider value={references.lookups}>
      <FeesTabHeader
        createLabel={t("grants.scholarships.actions.create")}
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
        scope="scholarships"
        icon={GraduationCap}
        hasActiveFilter={hasActiveFilter}
        searchInput={state.searchInput}
        onSearchInputChange={state.setSearchInput}
        status={state.filters.status}
        onStatusChange={(status) => {
          state.setFilters({ status });
        }}
        statusOptions={SCHOLARSHIP_STATUSES.map((status) => ({
          id: status,
          name: enumLabel(t, SCHOLARSHIP_STATUS_LABEL_KEY, status),
        }))}
        student={state.filters.student}
        onClearStudent={() => {
          state.setFilters({ student: "" });
        }}
      />
      {creating && (
        <ScholarshipFormDialog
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
          facts={awardFacts(decideTarget.record)}
          queryModule={SCHOLARSHIPS_QUERY_MODULE}
          approve={() =>
            Services.scholarships.approveScholarship(
              decideTarget.record.id,
              decideTarget.record.updated_at,
            )
          }
          reject={(reason) =>
            Services.scholarships.rejectScholarship(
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
      {moveTarget && (
        <ScholarshipStatusDialog
          open
          onOpenChange={(open) => {
            if (!open) setMoveTarget(null);
          }}
          scholarship={moveTarget.scholarship}
          to={moveTarget.to}
        />
      )}
    </NameLookupProvider>
  );
}
