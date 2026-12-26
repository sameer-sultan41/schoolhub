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

/** The form for an answer's report, and what the question left open. A setting `definition` lacks,
 * or a value it cannot show, is unreadable: without it the report would show more. */
export function readResolvedReport(
  definition: ReportDefinition,
  { filters, period, compare }: ResolvedReport,
): ResolvedReportForm {
  const values = readReportFormValues(definition, {
    filterNames: Object.keys(filters),
    filter: (name) => filters[name] ?? null,
    period: (part) => period?.[PERIOD_PARTS[part]] ?? null,
    compare,
  });
  const openFields = definition.filters
    .filter(({ name }) => filters[name] === null)
    .map(({ name }) => reportFilterField(name));
  if (definition.period !== "none" && period === null) openFields.push(REPORT_PERIOD_FIELD);
  return { values, openFields };
}
