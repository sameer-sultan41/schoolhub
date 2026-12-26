"use client";

import { useId, type SubmitEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, cn } from "@schoolhub/ui";

import { DateRangeInputs } from "@/components/date-range-inputs";
import type {
  CertificateReportFormValues,
  CertificateReportKind,
  CertificateReportProblem,
} from "@/services";
import {
  CERTIFICATE_REPORT_CONFIG,
  CERTIFICATE_REPORT_MAX_RANGE_DAYS,
} from "@/services/modules/certificate-reports/certificate-reports-constant";
import { IssuanceFilters } from "./issuance-filters";

export interface CertificateReportFormProps {
  kind: CertificateReportKind;
  /** The values in effect, the dates with their default range. */
  values: CertificateReportFormValues;
  /** Why the report can't run as filled in, or `null`. */
  problem: CertificateReportProblem | null;
  isRunning: boolean;
  onChange: (updates: Partial<CertificateReportFormValues>) => void;
  onRun: () => void;
}

/** One report's options, and Run report. */
export function CertificateReportForm({
  kind,
  values,
  problem,
  isRunning,
  onChange,
  onRun,
}: CertificateReportFormProps) {
  const t = useTranslations("certificates.reports.form");
  const hintId = useId();
  const { range, issuanceFilters } = CERTIFICATE_REPORT_CONFIG[kind];
  const days = CERTIFICATE_REPORT_MAX_RANGE_DAYS;

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problem === null) onRun();
  }

  function hint() {
    if (problem !== null) return t(`problems.${problem}`, { days });
    return range ? t("rangeHint", { days }) : t("noRangeHint");
  }

  return (
    <form
      aria-label={t("label")}
      aria-describedby={hintId}
      className="flex flex-wrap items-end gap-2.5"
      onSubmit={handleSubmit}
      noValidate
    >
      {range && (
        <DateRangeInputs
          from={values.from}
          to={values.to}
          fromLabel={t("from")}
          toLabel={t("to")}
          onChange={onChange}
        />
      )}
      {issuanceFilters && <IssuanceFilters values={values} onChange={onChange} />}
      <Button type="submit" variant="primary" disabled={problem !== null || isRunning}>
        {isRunning ? t("running") : t("run")}
      </Button>
      <p
        id={hintId}
        aria-live="polite"
        className={cn(
          "w-full text-sm",
          problem === null ? "text-muted-foreground" : "text-destructive",
        )}
      >
        {hint()}
      </p>
    </form>
  );
}
