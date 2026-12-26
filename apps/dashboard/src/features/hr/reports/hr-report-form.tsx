"use client";

import { useId, type SubmitEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, cn } from "@schoolhub/ui";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { staffLeaveTypes } from "@/features/hr/config/shared/staff-leave-types";
import { UrlStaffPicker } from "@/features/hr/shared/url-staff-picker";
import {
  useCampuses,
  useDepartments,
  useDesignations,
  useLeaveTypeCatalogue,
} from "@/hooks/use-reference-data";
import type { HrReportKind, HrReportProblem } from "@/services";
import {
  HR_REPORT_KIND_FIELDS,
  HR_REPORT_VIEWS,
} from "@/services/modules/hr-reports/hr-reports-constant";
import type { HrReportFormFieldValues } from "./use-hr-report-form";

export interface HrReportFormProps {
  kind: HrReportKind;
  /** The values in effect, the dates with their default range. */
  values: HrReportFormFieldValues;
  /** Why the report can't run as filled in, or `null`. */
  problem: HrReportProblem | null;
  isRunning: boolean;
  onChange: (updates: Partial<HrReportFormFieldValues>) => void;
  onRun: () => void;
}

/**
 * One report's options: its range, the campus, department and designation, and what the kind
 * takes on top (a leave type, the calendar's view, the staff member). Every value lives in the URL;
 * Run report runs what the form says.
 */
export function HrReportForm({
  kind,
  values,
  problem,
  isRunning,
  onChange,
  onRun,
}: HrReportFormProps) {
  const t = useTranslations("hr.reports");
  const hintId = useId();
  const fields = HR_REPORT_KIND_FIELDS[kind];
  const campuses = useCampuses({ enabled: !fields.staff });
  const departments = useDepartments({ enabled: !fields.staff });
  const designations = useDesignations({ enabled: !fields.staff });
  const leaveTypes = useLeaveTypeCatalogue({ enabled: fields.leaveType });

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problem === null) onRun();
  }

  return (
    <form
      aria-label={t("form.label")}
      aria-describedby={hintId}
      className="flex flex-wrap items-end gap-2.5"
      onSubmit={handleSubmit}
      noValidate
    >
      {fields.staff && (
        <UrlStaffPicker
          value={values.staff}
          onChange={(staff) => {
            onChange({ staff });
          }}
        />
      )}
      <DateRangeInputs
        from={values.from}
        to={values.to}
        fromLabel={t("form.from")}
        toLabel={t("form.to")}
        onChange={onChange}
      />
      {!fields.staff && (
        <>
          <FilterSelect
            label={t("form.campus")}
            allLabel={t("form.allCampuses")}
            value={values.campus}
            options={campuses.data ?? []}
            onChange={(campus) => {
              onChange({ campus });
            }}
          />
          <FilterSelect
            label={t("form.department")}
            allLabel={t("form.allDepartments")}
            value={values.department}
            options={departments.data ?? []}
            onChange={(department) => {
              onChange({ department });
            }}
          />
          <FilterSelect
            label={t("form.designation")}
            allLabel={t("form.allDesignations")}
            value={values.designation}
            options={designations.data ?? []}
            onChange={(designation) => {
              onChange({ designation });
            }}
          />
        </>
      )}
      {fields.leaveType && (
        <FilterSelect
          label={t("form.leaveType")}
          allLabel={t("form.allLeaveTypes")}
          value={values.leave_type}
          options={staffLeaveTypes(leaveTypes.data)}
          onChange={(leaveType) => {
            onChange({ leave_type: leaveType });
          }}
        />
      )}
      {fields.view && (
        <FilterSelect
          label={t("form.view")}
          value={values.view}
          options={HR_REPORT_VIEWS.map((view) => ({ id: view, name: t(`form.views.${view}`) }))}
          onChange={(view) => {
            onChange({ view });
          }}
        />
      )}
      <Button type="submit" variant="primary" disabled={problem !== null || isRunning}>
        {isRunning ? t("form.running") : t("form.run")}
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
          ? t("form.rangeHint", { days: fields.maxRangeDays })
          : t(`form.problems.${problem}`, { days: fields.maxRangeDays })}
      </p>
    </form>
  );
}
