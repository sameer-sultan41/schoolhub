import type { ReportDefinition, ReportPeriodValues } from "@/services/modules/reporting/catalog";
import {
  readReportFormValues,
  REPORT_PERIOD_FIELD,
  reportFilterField,
} from "@/services/modules/reporting/catalog/catalog-helper";
import type { ResolvedReport, ResolvedReportForm } from "./questions-type";

const PERIOD_PARTS = {
  name: "name",
  from: "start_date",
  to: "end_date",
  date: "date",
} as const satisfies Record<keyof ReportPeriodValues, string>;

/** The form for an answer's report. A value the form cannot show counts as left open. */
export function readResolvedReport(
  definition: ReportDefinition,
  { filters, period, compare }: ResolvedReport,
): ResolvedReportForm {
  const read = readReportFormValues(definition, {
    filter: (name) => filters[name] ?? null,
    period: (part) => period?.[PERIOD_PARTS[part]] ?? null,
    compare,
  });
  const openFields = definition.filters
    .filter(({ name }) => filters[name] === null)
    .map(({ name }) => reportFilterField(name));
  if (definition.period !== "none" && period === null) openFields.push(REPORT_PERIOD_FIELD);
  return {
    values: { ...read, unreadable: [] },
    openFields: [...openFields, ...read.unreadable],
  };
}
