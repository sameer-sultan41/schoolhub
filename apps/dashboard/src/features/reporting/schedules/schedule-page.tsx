"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { Paths } from "@/config/paths";
import { isReportRefusal, ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useCurrentUser } from "@/hooks/use-current-user";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportScheduleRecord } from "@/services";
import { SCHEDULES_RESOURCE } from "@/services/modules/reporting/schedules/schedules-constant";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { RunsTable } from "./runs-table";
import { scheduleActions, type ScheduleAction } from "./schedule-access";
import { ScheduleDialog } from "./schedule-dialog";
import { ScheduleFacts } from "./schedule-facts";
import { useScheduleLabels } from "./use-schedule-labels";

/** The order the buttons are shown in; at most one of the first two applies. */
const ACTIONS: readonly ScheduleAction[] = ["pause", "resume", "edit", "delete"];

/** `/reports/schedules/{id}`: one schedule and every time it ran. A failed run's notice opens it. */
export function SchedulePage({ scheduleId }: { scheduleId: string }) {
  const t = useTranslations("reporting.schedules");
  const labels = useScheduleLabels();
  const router = useRouter();
  const { data: user } = useCurrentUser();
  // With the schedule as it was on opening: an edit must not be compared with a later read.
  const [target, setTarget] = useState<{
    action: ScheduleAction;
    schedule: ReportScheduleRecord;
  } | null>(null);
  const [isDeleted, setIsDeleted] = useState(false);
  const query = useQuery({
    queryKey: queryKeys.detail(SAVED_REPORTING_QUERY_MODULE, SCHEDULES_RESOURCE, scheduleId),
    queryFn: () => Services.reportSchedules.fetchSchedule(scheduleId),
  });
  const schedule = isReportRefusal(query.error) ? undefined : query.data;

  function content() {
    if (query.isPending || isDeleted) return <ReportLoading label={t("page.loading")} />;
    if (schedule === undefined) {
      return (
        <ReportLoadError
          error={query.error}
          fallback={t("page.loadError")}
          onRetry={() => {
            void query.refetch();
          }}
          notFound={{
            title: t("page.notFoundTitle"),
            description: t("page.notFoundDescription"),
            href: Paths.REPORTS_SCHEDULES,
            linkLabel: t("title"),
          }}
        />
      );
    }
    return (
      <div className="space-y-5">
        {schedule.paused_reason !== null && (
          <Alert variant="warning" appearance="light">
            <AlertContent>
              <AlertTitle>{labels.pausedReason(schedule.paused_reason)}</AlertTitle>
              <AlertDescription>
                {t(schedule.is_own ? "page.resumeOwn" : "page.resumeOthers")}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}
        <ScheduleFacts schedule={schedule} />
        <RunsTable schedule={schedule} />
        {target !== null && (
          <ScheduleDialog
            {...target}
            onClose={() => {
              setTarget(null);
            }}
            onDeleted={() => {
              setIsDeleted(true);
              router.replace(Paths.REPORTS_SCHEDULES);
            }}
          />
        )}
      </div>
    );
  }

  const can = schedule && !isDeleted ? scheduleActions(user, schedule) : null;
  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={
            <bdi className="wrap-anywhere">{schedule?.saved_report_name ?? t("page.title")}</bdi>
          }
          description={schedule && labels.timing(schedule)}
        />
        {schedule && can && (
          <ToolbarActions>
            {ACTIONS.filter((name) => can[name]).map((name) => (
              <Button
                // Pause and Resume are one button, so the focus stays on it.
                key={name === "resume" ? "pause" : name}
                variant={name === "delete" ? "destructive" : "outline"}
                onClick={() => {
                  setTarget({ action: name, schedule });
                }}
              >
                {t(`actions.${name}`)}
              </Button>
            ))}
          </ToolbarActions>
        )}
      </Toolbar>
      {content()}
    </>
  );
}
