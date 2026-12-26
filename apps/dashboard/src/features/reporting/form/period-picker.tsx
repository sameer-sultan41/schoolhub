"use client";

import { useTranslations } from "next-intl";
import { Input } from "@schoolhub/ui";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import type { ReportDefinition, ReportPeriodName, ReportPeriodValues } from "@/services";
import {
  REPORT_MAX_DATE,
  REPORT_PERIOD_NAMES,
} from "@/services/modules/reporting/catalog/catalog-constant";
import { ReportField } from "./report-field";

export interface PeriodPickerProps {
  /** The report's period kind; a report with none has no picker. */
  kind: ReportDefinition["period"];
  value: ReportPeriodValues;
  onChange: (value: ReportPeriodValues) => void;
  error?: string;
  /** The link's period could not be read. */
  isUnreadable?: boolean;
  /** The school's date, which custom dates start from; undefined while it is not known. */
  today?: string;
}

/** A report's period: a named one, or custom dates. Controlled, and unaware of any page. */
export function PeriodPicker({
  kind,
  value,
  onChange,
  error,
  isUnreadable = false,
  today,
}: PeriodPickerProps) {
  const t = useTranslations("reporting");
  if (kind === "none") return null;

  const names = REPORT_PERIOD_NAMES[kind];
  const isCustom = value.name === "custom";

  function choose(name: ReportPeriodName) {
    if (name !== "custom" || today === undefined) onChange({ ...value, name });
    else if (kind === "as_of") onChange({ ...value, name, date: value.date || today });
    else {
      const monthStart = `${today.slice(0, "YYYY-MM".length)}-01`;
      onChange({ ...value, name, from: value.from || monthStart, to: value.to || today });
    }
  }

  return (
    <ReportField label={t("form.period")} error={error}>
      {(errorProps) => (
        <div className="flex flex-wrap gap-2">
          <FilterSelect
            // With custom dates, what is wrong is in the dates beside it.
            {...(isCustom ? {} : errorProps)}
            label={t("form.period")}
            value={isUnreadable && !isCustom ? "" : value.name}
            onChange={(picked) => {
              const name = names.find((known) => known === picked);
              if (name) choose(name);
            }}
            options={names.map((name) => ({ id: name, name: t(`periods.${name}`) }))}
          />
          {isCustom && kind === "range" && (
            <DateRangeInputs
              {...errorProps}
              from={value.from}
              to={value.to}
              fromLabel={t("form.from")}
              toLabel={t("form.to")}
              max={REPORT_MAX_DATE}
              onChange={(dates) => {
                onChange({ ...value, ...dates });
              }}
            />
          )}
          {isCustom && kind === "as_of" && (
            <Input
              {...errorProps}
              type="date"
              max={REPORT_MAX_DATE}
              className="w-full sm:w-40"
              aria-label={t("form.date")}
              value={value.date}
              onChange={(event) => {
                onChange({ ...value, date: event.target.value });
              }}
            />
          )}
        </div>
      )}
    </ReportField>
  );
}
