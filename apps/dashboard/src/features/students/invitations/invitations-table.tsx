"use client";

import { useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState, Tabs, TabsContent } from "@schoolhub/ui";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";

import { PagedGridCard } from "@/components/paged-grid-card";
import { ResponsiveTabsList } from "@/components/responsive-tabs-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import {
  Services,
  type GuardianInvitationPageQuery,
  type GuardianInvitationRow,
  type InvitationState,
} from "@/services";
import {
  GUARDIAN_INVITATIONS_ACTIONS_COLUMN_ID,
  GUARDIAN_INVITATIONS_DEFAULT_SORTING,
  GUARDIAN_INVITATIONS_RESOURCE,
  GUARDIAN_INVITATIONS_SORT_FIELD,
  GUARDIAN_INVITATIONS_SORTABLE_IDS,
  GUARDIAN_INVITATIONS_SUMMARY_RESOURCE,
  GUARDIAN_INVITATIONS_URL_FILTERS,
  GUARDIAN_UPDATE_PERMISSION,
  INVITATION_STATES,
  SENDABLE_INVITATION_STATES,
} from "@/services/modules/guardian-invitations/guardian-invitations-constant";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";
import { useInvitationColumns } from "./invitation-columns";
import { InvitationFilters, type InvitationFilterValues } from "./invitation-filters";
import { InvitationJobCard } from "./invitation-job-card";
import { GuardianEditorDialog, OpenedStudentSheet } from "./invitation-row-dialogs";
import { InvitationSelectionBar } from "./invitation-selection-bar";
import { SendInvitationsDialog } from "./send-invitations-dialog";
import { useGuardianEditor } from "./use-guardian-editor";
import { useInvitationJob } from "./use-invitation-job";
import { useOpenedStudent } from "./use-opened-student";
import { useReviewedSelection } from "./use-reviewed-selection";

const toPlacement = (filters: InvitationFilterValues) => ({
  campusId: filters.campus,
  classId: filters.class,
  sectionId: filters.section,
});

/** A problem left in the address by another tab narrows nothing. */
const toFilterQuery = (filters: InvitationFilterValues) => ({
  state: filters.state,
  problem: filters.state === "problem" ? filters.problem : "",
  ...toPlacement(filters),
});

/** Every guardian by whether they can be invited: check them, tick them, send, and see the result. */
export function InvitationsTable() {
  const t = useTranslations("students.invitations");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const canEdit = hasPermission(currentUser, GUARDIAN_UPDATE_PERMISSION);
  const selection = useReviewedSelection();
  const editor = useGuardianEditor(selection.drop);
  const opened = useOpenedStudent();
  const sending = useInvitationJob();
  // Where the focus goes when the control that had it is gone.
  const listRef = useRef<HTMLDivElement>(null);
  const jobRef = useRef<HTMLDivElement>(null);
  const focusList = () => listRef.current?.focus();
  const [isConfirming, setIsConfirming] = useState(false);

  const columns = useInvitationColumns({
    canEdit,
    onEdit: editor.edit,
    onOpenStudent: opened.open,
  });
  const list = usePagedList<
    GuardianInvitationRow,
    keyof InvitationFilterValues,
    GuardianInvitationPageQuery
  >({
    queryModule: STUDENTS_QUERY_MODULE,
    resource: GUARDIAN_INVITATIONS_RESOURCE,
    columns,
    urlFilters: GUARDIAN_INVITATIONS_URL_FILTERS,
    sortField: GUARDIAN_INVITATIONS_SORT_FIELD,
    sortableIds: GUARDIAN_INVITATIONS_SORTABLE_IDS,
    defaultSorting: GUARDIAN_INVITATIONS_DEFAULT_SORTING,
    actionsColumnId: GUARDIAN_INVITATIONS_ACTIONS_COLUMN_ID,
    showActions: true,
    canSelectRow: (guardian) => SENDABLE_INVITATION_STATES.includes(guardian.state),
    selection: { state: selection.rowSelection, onChange: selection.tick },
    toFilterQuery,
    fetchPage: Services.guardianInvitations.fetchInvitationPage,
  });
  const { filters, search, setFilters } = list;
  const state = filters.state as InvitationState;
  const matching = { ...toFilterQuery(filters), search };
  const matchKey = JSON.stringify(matching);
  selection.keepInStep(matchKey, list.rows);

  const counted = { ...toPlacement(filters), search };
  const summary = useQuery({
    queryKey: queryKeys.list(STUDENTS_QUERY_MODULE, GUARDIAN_INVITATIONS_SUMMARY_RESOURCE, counted),
    queryFn: () => Services.guardianInvitations.fetchInvitationSummary(counted),
    placeholderData: keepPreviousData,
  });
  const states = summary.data?.states;
  // Stable, so the tab list measures itself again only when a label changes.
  const tabs = useMemo(
    () =>
      INVITATION_STATES.map((value) => ({
        value,
        label: states
          ? t("withCount", { label: t(`states.${value}`), count: states[value] })
          : t(`states.${value}`),
      })),
    [t, states],
  );

  const selectAll = useMutation({
    mutationFn: (asked: { matching: typeof matching; revision: number }) =>
      Services.guardianInvitations.fetchInvitationSelection(asked.matching),
    onSuccess: ({ items }, asked) => {
      selection.takeAll(asked.revision, items);
    },
    onError: (error) => {
      toast.error(resolveErrorMessage(error, tErrors, t("selection.failed"), NON_FIELD));
    },
  });

  const count = selection.guardians.length;
  const canSelectMore = list.table.getIsAllPageRowsSelected() && list.totalCount > count;
  const selectTab = (value: string) => {
    setFilters({ state: value, problem: "" });
  };

  return (
    <div className="space-y-4">
      {sending.job && (
        <InvitationJobCard
          job={sending.job}
          ref={jobRef}
          onDismiss={() => {
            sending.dismiss();
            focusList();
          }}
          onReadAgain={() => {
            sending.readAgain();
            jobRef.current?.focus();
          }}
        />
      )}
      <Tabs value={state} onValueChange={selectTab} className="space-y-4">
        <ResponsiveTabsList
          items={tabs}
          value={state}
          onValueChange={selectTab}
          moreLabel={t("moreStates")}
          label={t("statesLabel")}
          className="relative border-b border-border"
        />
        <TabsContent ref={listRef} value={state} className="space-y-4">
          <p className="text-sm text-muted-foreground">{t(`stateHints.${state}`)}</p>
          <PagedGridCard
            table={list.table}
            query={list.query}
            totalCount={list.totalCount}
            isStalePage={list.isStalePage}
            caption={t("list.caption")}
            loadErrorMessage={t("list.loadError")}
            bulkActions={
              count > 0 && (
                <InvitationSelectionBar
                  count={count}
                  selectable={canSelectMore ? list.totalCount : null}
                  onSelectAll={() => {
                    selectAll.mutate({ matching, revision: selection.revision });
                    focusList();
                  }}
                  isSelectingAll={selectAll.isPending}
                  onClear={() => {
                    selection.clear();
                    focusList();
                  }}
                  leftOut={selection.leftOut}
                  onInvite={() => {
                    setIsConfirming(true);
                  }}
                  isBusy={sending.isBusy}
                />
              )
            }
            filters={
              <InvitationFilters
                searchInput={list.searchInput}
                onSearch={list.setSearchInput}
                filters={filters}
                onFilter={setFilters}
                problemCounts={summary.data?.problems}
              />
            }
            emptyState={
              <EmptyState
                icon={MailCheck}
                title={t("list.emptyTitle")}
                description={t("list.emptyDescription")}
              />
            }
          />
        </TabsContent>
      </Tabs>
      {isConfirming && (
        <SendInvitationsDialog
          guardians={selection.guardians}
          onClose={() => {
            setIsConfirming(false);
          }}
          onStarted={(jobId) => {
            setIsConfirming(false);
            selection.clear();
            sending.follow(jobId);
          }}
          onStartedFocus={() => jobRef.current?.focus()}
        />
      )}
      {editor.guardian && (
        <GuardianEditorDialog
          guardian={editor.guardian}
          onClose={editor.close}
          onSaved={editor.onSaved}
          onSavedFocus={focusList}
        />
      )}
      {opened.student && <OpenedStudentSheet student={opened.student} onClose={opened.close} />}
    </div>
  );
}
