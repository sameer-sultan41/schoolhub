"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { SortingState } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import { INTERVIEW_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type InterviewRow, type InterviewStatus } from "@/services";
import {
  INTERVIEW_STATUSES,
  INTERVIEWS_ORDERING,
  INTERVIEWS_RESOURCE,
  INTERVIEWS_URL_FILTERS,
} from "@/services/modules/admissions/interviews/interviews-constant";
import {
  groupInterviewsByDay,
  parseInterviewActions,
} from "@/services/modules/admissions/interviews/interviews-helper";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { AdmissionsPager } from "@/features/admissions/admissions-pager";
import { CancelInterviewDialog } from "./cancel-interview-dialog";
import { RecordResultDialog } from "./record-result-dialog";
import { RescheduleInterviewDialog } from "./reschedule-interview-dialog";

const NO_COLUMNS: readonly string[] = [];
const NO_SORTING: SortingState = [];

type OpenDialog = { kind: "record" | "reschedule" | "cancel"; interview: InterviewRow } | null;

/** Interviews grouped by day. A row's actions come from the server's `allowed_actions` and the
 * viewer's `admissions.interview.update`; the API enforces both. */
export function InterviewsList() {
  const t = useTranslations("admissions.interviews");
  const tAdmissions = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const canUpdate = hasPermission(user, "admissions.interview.update");
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const { filters, setFilters, pagination, setPageIndex } = useDataGridUrlState({
    filters: INTERVIEWS_URL_FILTERS,
    sortableIds: NO_COLUMNS,
    defaultSorting: NO_SORTING,
    hideableIds: NO_COLUMNS,
    trimSearch: false,
  });

  const params = {
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ordering: INTERVIEWS_ORDERING,
    status: filters.status === FILTER_ALL ? undefined : (filters.status as InterviewStatus),
  };
  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, INTERVIEWS_RESOURCE, params),
    queryFn: () => Services.interviews.fetchInterviewPage(params),
    placeholderData: keepPreviousData,
  });
  const { pageCount } = usePageClamp({
    pageMeta: query.data?.pagination,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex: pagination.pageIndex,
    setPageIndex,
  });
  const days = useMemo(() => groupInterviewsByDay(query.data?.items ?? []), [query.data]);
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeStyle: "short" }),
    [locale],
  );

  const body = (() => {
    if (query.isError) {
      return (
        <LoadErrorCard
          message={t("loadError")}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    if (!query.data) {
      return (
        <div role="status">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-32 w-full" />
        </div>
      );
    }
    if (days.length === 0) {
      return (
        <Card>
          <CardContent className="space-y-1 p-6">
            <p className="font-medium">{t("empty")}</p>
            <p className="text-sm text-muted-foreground">{t("emptyDescription")}</p>
          </CardContent>
        </Card>
      );
    }
    return days.map((day) => (
      <Card key={day.day}>
        <CardHeader>
          <CardTitle>{formatDate(day.at, locale)}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {day.items.map((interview) => {
              const actions = canUpdate ? parseInterviewActions(interview.allowed_actions) : [];
              return (
                <li key={interview.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium">
                      {timeFormat.format(new Date(interview.scheduled_at))} ·{" "}
                      {interview.applicant_name}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("withInterviewer", { name: interview.interviewer_name })} ·{" "}
                      {t("minutes", { minutes: interview.duration_minutes })} ·{" "}
                      {t(`modes.${interview.mode}`)}
                      {interview.location ? ` · ${interview.location}` : ""}
                    </p>
                    {interview.status === "completed" && (
                      <p className="text-sm">
                        {interview.score ? `${interview.score} · ` : ""}
                        {t(`recommendations.${interview.recommendation}`)}
                      </p>
                    )}
                  </div>
                  <AdmissionsStatusBadge status={interview.status} style={INTERVIEW_STATUS_STYLE} />
                  {actions.includes("recordResult") && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setDialog({ kind: "record", interview });
                      }}
                    >
                      {t("actions.recordResult")}
                    </Button>
                  )}
                  {actions.includes("reschedule") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDialog({ kind: "reschedule", interview });
                      }}
                    >
                      {t("actions.reschedule")}
                    </Button>
                  )}
                  {actions.includes("cancel") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDialog({ kind: "cancel", interview });
                      }}
                    >
                      {t("actions.cancel")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    ));
  })();

  return (
    <div className="space-y-4">
      <Select
        value={filters.status}
        onValueChange={(value) => {
          setFilters({ status: value });
        }}
      >
        <SelectTrigger className="w-full sm:w-48" aria-label={t("filterStatus")}>
          <SelectValue placeholder={t("filterStatus")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("allStatuses")}</SelectItem>
          {INTERVIEW_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(tAdmissions, INTERVIEW_STATUS_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {body}
      <AdmissionsPager
        pageIndex={pagination.pageIndex}
        pageCount={pageCount}
        setPageIndex={setPageIndex}
      />
      {dialog?.kind === "record" && (
        <RecordResultDialog
          open
          onOpenChange={() => {
            setDialog(null);
          }}
          interviewId={dialog.interview.id}
          applicantName={dialog.interview.applicant_name}
        />
      )}
      {dialog?.kind === "reschedule" && (
        <RescheduleInterviewDialog
          open
          onOpenChange={() => {
            setDialog(null);
          }}
          interview={dialog.interview}
        />
      )}
      {dialog?.kind === "cancel" && (
        <CancelInterviewDialog
          open
          onOpenChange={() => {
            setDialog(null);
          }}
          interviewId={dialog.interview.id}
        />
      )}
    </div>
  );
}
