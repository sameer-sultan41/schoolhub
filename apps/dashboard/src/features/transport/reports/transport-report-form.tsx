"use client";

import { useId, type SubmitEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, cn, Input } from "@schoolhub/ui";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { VEHICLE_STATUS_KEYS } from "@/features/transport/shared/transport-labels";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import type {
  TransportReportFormValues,
  TransportReportKind,
  TransportReportProblem,
} from "@/services";
import {
  TRANSPORT_REPORT_FIELDS,
  TRANSPORT_REPORT_MAX_RANGE_DAYS,
} from "@/services/modules/transport/reports/transport-reports-constant";
import { VEHICLE_STATUSES } from "@/services/modules/transport/vehicles/vehicles-constant";

export interface TransportReportFormProps {
  kind: TransportReportKind;
  /** The values in effect, a blank date as its default. */
  values: TransportReportFormValues;
  problem: TransportReportProblem | null;
  isRunning: boolean;
  onChange: (updates: Partial<TransportReportFormValues>) => void;
  onRun: () => void;
}

/** One report's options, every value in the URL; Run report runs what the form says. */
export function TransportReportForm({
  kind,
  values,
  problem,
  isRunning,
  onChange,
  onRun,
}: TransportReportFormProps) {
  const t = useTranslations("transport");
  const hintId = useId();
  const fields = TRANSPORT_REPORT_FIELDS[kind];
  const { options: campuses } = useCampusOptions();
  const days = TRANSPORT_REPORT_MAX_RANGE_DAYS;

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problem === null) onRun();
  }

  return (
    <form
      aria-label={t("reports.form.label")}
      aria-describedby={hintId}
      className="flex flex-wrap items-end gap-2.5"
      onSubmit={handleSubmit}
      noValidate
    >
      {fields.period && (
        <DateRangeInputs
          from={values.from}
          to={values.to}
          fromLabel={t("reports.form.from")}
          toLabel={t("reports.form.to")}
          onChange={onChange}
        />
      )}
      {fields.day && (
        <Input
          type="date"
          className="w-full sm:w-40"
          aria-label={t("reports.form.day")}
          value={values.day}
          onChange={(event) => {
            onChange({ day: event.target.value });
          }}
        />
      )}
      <FilterSelect
        label={t("fields.campus")}
        allLabel={t("list.anyCampus")}
        value={values.campus}
        options={campuses}
        onChange={(campus) => {
          onChange({ campus });
        }}
      />
      {fields.status && (
        <FilterSelect
          label={t("fields.status")}
          allLabel={t("list.allStatuses")}
          value={values.status}
          options={VEHICLE_STATUSES.map((id) => ({ id, name: t(VEHICLE_STATUS_KEYS[id]) }))}
          onChange={(status) => {
            onChange({ status });
          }}
        />
      )}
      <Button type="submit" variant="primary" disabled={problem !== null || isRunning}>
        {isRunning ? t("reports.form.running") : t("reports.form.run")}
      </Button>
      <p
        id={hintId}
        aria-live="polite"
        className={cn(
          "w-full text-sm",
          problem === null ? "text-muted-foreground" : "text-destructive",
        )}
      >
        {problem === null
          ? t(`reports.form.hints.${kind}`, { days })
          : t(`reports.form.problems.${problem}`, { days })}
      </p>
    </form>
  );
}
