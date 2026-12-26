"use client";

import { useTranslations } from "next-intl";
import { Input } from "@schoolhub/ui";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useSchoolToday } from "@/hooks/use-school-today";
import { enumLabel } from "@/lib/enum-label";
import type { InventoryReportFormValues, InventoryReportKindFields } from "@/services";
import { INVENTORY_REPORT_KINDS } from "@/services/modules/inventory/inventory-reports/inventory-reports-constant";
import { AssetReportFilters } from "./asset-report-filters";
import { REPORT_KIND_LABEL_KEY } from "./report-labels";
import { useReportLookups } from "./use-report-lookups";

export interface ReportFormProps {
  values: InventoryReportFormValues;
  /** `null` for a kind the screen does not know. */
  fields: InventoryReportKindFields | null;
  onChange: (updates: Partial<InventoryReportFormValues>) => void;
}

/** The report's options: which report, and only the filters it takes. Every value lives in the URL
 * and the report on screen follows it. */
export function ReportForm({ values, fields, onChange }: ReportFormProps) {
  const t = useTranslations("inventory");
  const today = useSchoolToday();
  const { campus, category } = useReportLookups({ withCategories: fields?.asset === true });

  return (
    <form
      aria-label={t("reports.form.label")}
      className="flex flex-wrap items-end gap-2.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <FilterSelect
        label={t("reports.form.kind")}
        value={values.kind}
        options={INVENTORY_REPORT_KINDS.map((kind) => ({
          id: kind,
          name: enumLabel(t, REPORT_KIND_LABEL_KEY, kind),
        }))}
        onChange={(kind) => {
          onChange({ kind });
        }}
      />
      {fields?.period && (
        <DateRangeInputs
          from={values.from}
          to={values.to}
          fromLabel={t("reports.form.from")}
          toLabel={t("reports.form.to")}
          onChange={onChange}
        />
      )}
      {fields?.asOf && (
        <Input
          type="date"
          className="w-full sm:w-40"
          aria-label={t("reports.form.asOf")}
          value={values.as_of}
          max={today}
          onChange={(event) => {
            onChange({ as_of: event.target.value });
          }}
        />
      )}
      <LookupGate
        canRead={campus.canRead}
        noAccess={t("assets.lookups.campus.noAccess")}
        loadError={t("assets.lookups.campus.loadError")}
        query={campus.query}
      >
        <FilterSelect
          label={t("assets.filters.campus")}
          allLabel={t("assets.filters.campusAll")}
          value={values.campus}
          options={withStoredOption(campus.options, values.campus, t("assets.unavailable"))}
          onChange={(next) => {
            onChange({ campus: next });
          }}
        />
      </LookupGate>
      {fields?.asset && (
        <AssetReportFilters values={values} category={category} onChange={onChange} />
      )}
    </form>
  );
}
