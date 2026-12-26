"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent } from "@schoolhub/ui";

import { DetailFact } from "@/components/detail-fact";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import type { ReportScheduleRecord } from "@/services";
import { recordToScheduleFormValues } from "@/services/modules/reporting/schedules/schedules-helper";
import { NextRun, ScheduleBadge } from "./schedule-state";
import { useRecipientLabel } from "./use-recipient-label";
import { useScheduleLabels } from "./use-schedule-labels";

/** What a schedule sends, when, and to whom. Its page says why it is paused. */
export function ScheduleFacts({ schedule }: { schedule: ReportScheduleRecord }) {
  const t = useTranslations("reporting.schedules");
  const labels = useScheduleLabels();
  const reportLabels = useReportLabels();
  const recipientLabel = useRecipientLabel();
  const { recipients } = recordToScheduleFormValues(schedule);

  return (
    <Card>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailFact label={t("facts.report")}>
            {reportLabels.titleOf(schedule.report_key)}
          </DetailFact>
          <DetailFact label={t("columns.timing")}>
            {t("facts.timing", { timing: labels.timing(schedule), timeZone: schedule.timezone })}
          </DetailFact>
          <DetailFact label={t("form.format")}>{schedule.format.toUpperCase()}</DetailFact>
          <DetailFact label={t("columns.state")}>
            <ScheduleBadge schedule={schedule} />
          </DetailFact>
          <DetailFact label={t("columns.next")}>
            <NextRun schedule={schedule} />
          </DetailFact>
          <DetailFact label={t("columns.owner")}>
            {schedule.is_own ? t("you") : <bdi>{schedule.owner_name ?? t("gone")}</bdi>}
          </DetailFact>
          <DetailFact label={t("form.recipients")}>
            <ul>
              {recipients.map((recipient) => (
                <li key={`${recipient.kind}:${recipient.id}`} className="wrap-anywhere">
                  <bdi>{recipientLabel(recipient)}</bdi>
                </li>
              ))}
            </ul>
          </DetailFact>
        </dl>
      </CardContent>
    </Card>
  );
}
