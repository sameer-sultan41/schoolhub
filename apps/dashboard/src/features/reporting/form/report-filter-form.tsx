"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, Input } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import type {
  CatalogFormValues,
  ReportDefinition,
  ReportFilterDefinition,
  ReportFormIssue,
} from "@/services";
import {
  REPORT_COMPARISONS,
  REPORT_SEARCH_MAX_LENGTH,
} from "@/services/modules/reporting/catalog/catalog-constant";
import {
  REPORT_COMPARE_FIELD,
  REPORT_PERIOD_FIELD,
  reportFilterField,
  reportFormIssues,
} from "@/services/modules/reporting/catalog/catalog-helper";
import { DateFilter } from "./date-filter";
import { PeriodPicker } from "./period-picker";
import { ReferenceFilter } from "./reference-filter";
import { ReportField, type ReportFieldErrorProps } from "./report-field";

export interface ReportFilterFormProps {
  definition: ReportDefinition;
  value: CatalogFormValues;
  onChange: (value: CatalogFormValues) => void;
  /** The server's reasons it refused these values, by field: `filters.<name>`, `period`,
   * `compare`. */
  errors?: Readonly<Record<string, string>>;
  /** The school's date; undefined while it is not known. */
  today?: string;
}

/**
 * Everything one report can be asked for, built from its definition alone. Controlled and free of
 * page state: whoever renders it holds the values and decides what to do with them.
 */
export function ReportFilterForm({
  definition,
  value,
  onChange,
  errors = {},
  today,
}: ReportFilterFormProps) {
  const t = useTranslations("reporting");
  const labels = useReportLabels();
  const issues = reportFormIssues(definition, value);

  function issueText(issue: ReportFormIssue | undefined): string | undefined {
    // The name already says "(required)"; a form nobody has touched is not wrong yet.
    if (issue === undefined || issue.code === "required") return undefined;
    return t(`issues.${issue.code}`, { ...issue });
  }
  const errorOf = (field: string) => issueText(issues[field]) ?? errors[field];
  const isUnreadable = (field: string) => value.unreadable.includes(field);

  /** A field the person has set, or cleared, no longer holds what the link said. */
  function changeField(field: string, next: Partial<CatalogFormValues>) {
    onChange({
      ...value,
      ...next,
      unreadable: value.unreadable.filter((name) => name !== field),
    });
  }

  function control(
    filter: ReportFilterDefinition,
    label: string,
    errorProps: ReportFieldErrorProps,
  ) {
    const field = reportFilterField(filter.name);
    const current = value.filters[filter.name] ?? "";
    const change = (next: string) => {
      changeField(field, { filters: { ...value.filters, [filter.name]: next } });
    };
    switch (filter.kind) {
      case "reference":
        return (
          <ReferenceFilter
            {...errorProps}
            reportKey={definition.key}
            filter={filter.name}
            label={label}
            value={current}
            isUnreadable={isUnreadable(field)}
            onChange={change}
          />
        );
      case "enum":
        return (
          <FilterSelect
            {...errorProps}
            label={label}
            allLabel={filter.required ? undefined : labels.blank(filter.name)}
            value={current}
            isUnreadable={isUnreadable(field)}
            onChange={change}
            options={filter.choices.map((id) => ({ id, name: labels.value(id) }))}
          />
        );
      case "date":
        return (
          <DateFilter
            {...errorProps}
            label={label}
            value={current}
            isUnreadable={isUnreadable(field)}
            onChange={change}
          />
        );
      case "decimal":
        return (
          <Input
            {...errorProps}
            type="text"
            inputMode="decimal"
            maxLength={REPORT_SEARCH_MAX_LENGTH}
            className="w-full sm:w-40"
            aria-label={label}
            value={current}
            onChange={(event) => {
              change(event.target.value);
            }}
          />
        );
    }
  }

  const isEmpty =
    definition.filters.length === 0 &&
    definition.period === "none" &&
    definition.compare_on === null;
  if (isEmpty) return null;

  return (
    <Card>
      <CardContent>
        <div
          role="group"
          aria-label={t("form.label")}
          className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {definition.filters.map((filter) => {
            const name = labels.filter(filter.name);
            const label = filter.required ? t("form.required", { filter: name }) : name;
            return (
              <ReportField
                key={filter.name}
                label={label}
                error={errorOf(reportFilterField(filter.name))}
              >
                {(errorProps) => control(filter, label, errorProps)}
              </ReportField>
            );
          })}
          <PeriodPicker
            kind={definition.period}
            value={value.period}
            onChange={(period) => {
              changeField(REPORT_PERIOD_FIELD, { period });
            }}
            error={errorOf(REPORT_PERIOD_FIELD)}
            isUnreadable={isUnreadable(REPORT_PERIOD_FIELD)}
            today={today}
          />
          {definition.compare_on !== null && (
            <ReportField label={t("form.compare")} error={errorOf(REPORT_COMPARE_FIELD)}>
              {(errorProps) => (
                <FilterSelect
                  {...errorProps}
                  label={t("form.compare")}
                  allLabel={t("comparisons.none")}
                  value={value.compare}
                  isUnreadable={isUnreadable(REPORT_COMPARE_FIELD)}
                  onChange={(picked) => {
                    changeField(REPORT_COMPARE_FIELD, {
                      compare: REPORT_COMPARISONS.find((known) => known === picked) ?? "",
                    });
                  }}
                  options={REPORT_COMPARISONS.map((id) => ({ id, name: t(`comparisons.${id}`) }))}
                />
              )}
            </ReportField>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
