"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { ChoicesLoadError } from "@/features/reporting/shared/choices-load-error";
import { useReportDefinition } from "@/features/reporting/shared/use-report-definition";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { resolveErrorMessage } from "@/lib/error-message";
import type { ReportScheduleRecord } from "@/services";
import {
  FIRST_MISSING_MONTH_DAY,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_MONTH_DAYS,
  SCHEDULE_TIME_STEP_SECONDS,
  SCHEDULE_WEEKDAYS,
} from "@/services/modules/reporting/schedules/schedules-constant";
import type { ScheduleFormValues } from "@/services/modules/reporting/schedules/schedules.schema";
import { useScheduleLabels } from "./use-schedule-labels";

export interface ScheduleFormFieldsProps {
  form: UseFormReturn<ScheduleFormValues>;
  reportKey: string;
  /** The schedule being edited. */
  schedule?: ReportScheduleRecord;
}

/** When a report goes out and as which file. */
export function ScheduleFormFields({ form, reportKey, schedule }: ScheduleFormFieldsProps) {
  const t = useTranslations("reporting.schedules.form");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const labels = useScheduleLabels();
  const { timeZone: schoolTimeZone } = useSchoolTimeZone();
  const definition = useReportDefinition(reportKey);
  const [frequency, day] = useWatch({ control: form.control, name: ["frequency", "day"] });

  const timeZone = schedule?.timezone ?? schoolTimeZone;
  const formats = new Set(definition.data?.formats);
  if (schedule) formats.add(schedule.format);

  return (
    <>
      <FormSelectField
        form={form}
        name="frequency"
        label={t("frequency")}
        placeholder={t("frequency")}
        options={SCHEDULE_FREQUENCIES.map((id) => ({ id, name: labels.frequency(id) }))}
      />
      {frequency === "weekly" && (
        <FormSelectField
          form={form}
          name="weekday"
          label={t("weekday")}
          placeholder={t("weekday")}
          options={SCHEDULE_WEEKDAYS.map((weekday) => ({
            id: String(weekday),
            name: labels.weekday(weekday),
          }))}
        />
      )}
      {frequency === "monthly" && (
        <FormSelectField
          form={form}
          name="day"
          label={t("day")}
          placeholder={t("day")}
          options={SCHEDULE_MONTH_DAYS.map((id) => ({ id: String(id), name: String(id) }))}
          description={Number(day) >= FIRST_MISSING_MONTH_DAY ? t("shortMonths") : undefined}
        />
      )}
      <FormTextField
        form={form}
        name="time"
        type="time"
        step={SCHEDULE_TIME_STEP_SECONDS}
        label={timeZone === undefined ? t("time") : t("timeInZone", { timeZone })}
        description={t(schedule ? "timeChangeHint" : "timeHint")}
      />
      <FormSelectField
        form={form}
        name="format"
        label={t("format")}
        placeholder={definition.isPending ? tCommon("loading") : t("chooseFormat")}
        options={[...formats].map((id) => ({ id, name: id.toUpperCase() }))}
      />
      {definition.isError && (
        <ChoicesLoadError
          message={resolveErrorMessage(definition.error, tErrors, t("formatsError"))}
          onRetry={() => {
            void definition.refetch();
          }}
        />
      )}
    </>
  );
}
