"use client";

import { useTranslations } from "next-intl";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { MEMBER_TYPE_LABEL_KEY } from "@/features/library/shared/circulation-labels";
import { enumLabel } from "@/lib/enum-label";
import type { LibraryReportFormValues, LibraryReportKindFields } from "@/services";
import {
  LIBRARY_MEMBER_TYPES,
  LIBRARY_UTILIZATION_VIEWS,
} from "@/services/modules/library/reports/reports-constant";
import { UTILIZATION_VIEW_LABEL_KEY } from "./library-report-labels";

type NamedOptions = readonly { id: string; name: string }[];

export interface LibraryReportFormProps {
  values: LibraryReportFormValues;
  fields: LibraryReportKindFields;
  /** Each picker's options, or `null` when the viewer may not read that list. */
  campuses: NamedOptions | null;
  categories: NamedOptions | null;
  classes: NamedOptions | null;
  onChange: (updates: Partial<LibraryReportFormValues>) => void;
}

/** A report's filters: only the ones its kind takes. Blank dates mean the server's own period,
 * which is written out below them. */
export function LibraryReportForm({
  values,
  fields,
  campuses,
  categories,
  classes,
  onChange,
}: LibraryReportFormProps) {
  const t = useTranslations("library");
  const isDefaultPeriod = values.from === "" && values.to === "";

  return (
    <form
      aria-label={t("reports.form.label")}
      className="flex flex-col gap-2.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <div className="flex flex-wrap items-end gap-2.5">
        {fields.view && (
          <FilterSelect
            label={t("reports.form.view")}
            value={values.view}
            options={LIBRARY_UTILIZATION_VIEWS.map((view) => ({
              id: view,
              name: enumLabel(t, UTILIZATION_VIEW_LABEL_KEY, view),
            }))}
            onChange={(view) => {
              onChange({ view });
            }}
          />
        )}
        {fields.defaultDays !== null && (
          <DateRangeInputs
            from={values.from}
            to={values.to}
            fromLabel={t("reports.form.from")}
            toLabel={t("reports.form.to")}
            onChange={onChange}
          />
        )}
        {campuses !== null && (
          <FilterSelect
            label={t("reports.form.campus")}
            allLabel={t("reports.form.anyCampus")}
            value={values.campus}
            options={campuses}
            onChange={(campus) => {
              onChange({ campus });
            }}
          />
        )}
        {categories !== null && (
          <FilterSelect
            label={t("reports.form.category")}
            allLabel={t("reports.form.anyCategory")}
            value={values.category}
            options={categories}
            onChange={(category) => {
              onChange({ category });
            }}
          />
        )}
        {fields.borrower && (
          <FilterSelect
            label={t("reports.form.member")}
            allLabel={t("reports.form.anyMember")}
            value={values.member}
            options={LIBRARY_MEMBER_TYPES.map((type) => ({
              id: type,
              name: enumLabel(t, MEMBER_TYPE_LABEL_KEY, type),
            }))}
            onChange={(member) => {
              onChange({ member });
            }}
          />
        )}
        {fields.borrower && classes !== null && (
          <FilterSelect
            label={t("reports.form.class")}
            allLabel={t("reports.form.anyClass")}
            value={values.class}
            options={classes}
            onChange={(classId) => {
              onChange({ class: classId });
            }}
          />
        )}
      </div>
      {fields.defaultDays !== null && isDefaultPeriod && (
        <p className="text-sm text-muted-foreground">
          {t("reports.form.defaultPeriod", { days: fields.defaultDays })}
        </p>
      )}
    </form>
  );
}
