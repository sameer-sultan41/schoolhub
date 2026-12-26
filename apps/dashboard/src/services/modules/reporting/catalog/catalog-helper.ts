import { ApiError } from "@schoolhub/api-client";

import { isIsoDate, isUuid } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import type { ReportFormat } from "@/services/shared/report-export";
import {
  DEFAULT_REPORT_PERIOD,
  REPORT_AREAS,
  REPORT_COMPARISONS,
  REPORT_PERIOD_NAMES,
} from "./catalog-constant";
import type {
  ReportArea,
  ReportConfig,
  ReportDefinition,
  ReportFilterDefinition,
  ReportFormIssue,
  ReportFormIssues,
  CatalogFormValues,
  ReportPeriodValues,
  CatalogRun,
} from "./catalog-type";

/** The report form's pure helpers: plain data in, plain data out. */

/** The field a filter's issue is kept under, as the API's 422 names it. */
export const reportFilterField = (name: string) => `filters.${name}`;
export const REPORT_PERIOD_FIELD = "period";
export const REPORT_COMPARE_FIELD = "compare";

const DAY_MS = 86_400_000;

/** The group a report is listed under; `null` for an area this build does not know. */
export function reportArea(key: string): ReportArea | null {
  return REPORT_AREAS.find((area) => key.startsWith(`${area}.`)) ?? null;
}

/** Whether `value` can be shown by the filter's control. A decimal always can: the form keeps what
 * was typed and says what is wrong with it. */
function fitsFilter(filter: ReportFilterDefinition, value: string): boolean {
  switch (filter.kind) {
    case "reference":
      return isUuid(value);
    case "enum":
      return filter.choices.includes(value);
    case "date":
      return isIsoDate(value);
    case "decimal":
      return true;
  }
}

/** Where the form's values are read from, by name: the address, say. */
export interface ReportValuesSource {
  filter: (name: string) => string | null;
  period: (part: keyof ReportPeriodValues) => string | null;
  compare: string | null;
}

/** The custom dates each kind of period takes. */
const PERIOD_DAYS: Record<ReportDefinition["period"], readonly ("from" | "to" | "date")[]> = {
  range: ["from", "to"],
  as_of: ["date"],
  none: [],
};

/** The form's values from an untrusted source. A value the report cannot take is blank, and its
 * field is named in `unreadable`; a missing one is only blank. */
export function readReportFormValues(
  definition: ReportDefinition,
  source: ReportValuesSource,
): CatalogFormValues {
  const unreadable: string[] = [];
  const filters: Record<string, string> = {};
  for (const filter of definition.filters) {
    const value = source.filter(filter.name)?.trim() ?? "";
    if (value === "") continue;
    if (fitsFilter(filter, value)) filters[filter.name] = value;
    else unreadable.push(reportFilterField(filter.name));
  }

  const sentName = source.period("name") ?? "";
  const name = REPORT_PERIOD_NAMES[definition.period].find((known) => known === sentName);
  const days = { from: "", to: "", date: "" };
  let isPeriodRead = definition.period === "none" || sentName === "" || name !== undefined;
  for (const part of PERIOD_DAYS[definition.period]) {
    const value = source.period(part) ?? "";
    if (isIsoDate(value)) days[part] = value;
    else if (value !== "") isPeriodRead = false;
  }
  if (!isPeriodRead) unreadable.push(REPORT_PERIOD_FIELD);

  const sentCompare = definition.compare_on === null ? "" : (source.compare ?? "");
  const compare = REPORT_COMPARISONS.find((known) => known === sentCompare) ?? "";
  if (compare !== sentCompare) unreadable.push(REPORT_COMPARE_FIELD);

  return {
    filters,
    period: { name: name ?? DEFAULT_REPORT_PERIOD[definition.period], ...days },
    compare,
    unreadable,
  };
}

function decimalIssue(filter: ReportFilterDefinition, value: string): ReportFormIssue | null {
  if (!Regex.SIGNED_DECIMAL.test(value)) return { code: "number" };
  const { minimum, maximum, decimal_places: places } = filter;
  const number = Number(value);
  const isLow = minimum !== null && number < Number(minimum);
  const isHigh = maximum !== null && number > Number(maximum);
  if (isLow || isHigh) {
    if (minimum !== null && maximum !== null) {
      return { code: "numberRange", min: minimum, max: maximum };
    }
    if (minimum !== null) return { code: "numberMin", min: minimum };
    if (maximum !== null) return { code: "numberMax", max: maximum };
  }
  const written = value.split(".")[1]?.length ?? 0;
  return places !== null && written > places ? { code: "decimalPlaces", count: places } : null;
}

function periodIssue(
  definition: ReportDefinition,
  period: ReportPeriodValues,
): ReportFormIssue | null {
  if (definition.period === "none" || period.name !== "custom") return null;
  if (definition.period === "as_of") {
    if (period.date === "") return { code: "dateMissing" };
    return isIsoDate(period.date) ? null : { code: "dateInvalid" };
  }
  const { from, to } = period;
  if (from === "" || to === "") return { code: "datesMissing" };
  if (!isIsoDate(from) || !isIsoDate(to)) return { code: "dateInvalid" };
  if (to < from) return { code: "datesReversed" };
  // Both days are part of the period.
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  return days > definition.max_days ? { code: "rangeTooLong", count: definition.max_days } : null;
}

/** Everything that keeps the report from running, by field. Empty means it can run. */
export function reportFormIssues(
  definition: ReportDefinition,
  values: CatalogFormValues,
): ReportFormIssues {
  const issues: ReportFormIssues = {};
  for (const filter of definition.filters) {
    const value = values.filters[filter.name]?.trim() ?? "";
    let issue: ReportFormIssue | null = null;
    if (value === "") issue = filter.required ? { code: "required" } : null;
    else if (filter.kind === "decimal") issue = decimalIssue(filter, value);
    else if (filter.kind === "date" && !isIsoDate(value)) issue = { code: "dateInvalid" };
    if (issue) issues[reportFilterField(filter.name)] = issue;
  }
  const issue = periodIssue(definition, values.period);
  if (issue) issues[REPORT_PERIOD_FIELD] = issue;
  // Last: a blank left by a value nobody could read is not a blank the person chose.
  for (const field of values.unreadable) issues[field] = { code: "unreadable" };
  return issues;
}

/** The body of a run, holding only what the report takes. */
export function toReportConfig(
  definition: ReportDefinition,
  values: CatalogFormValues,
): ReportConfig {
  const filters: Record<string, string> = {};
  for (const { name } of definition.filters) {
    const value = values.filters[name]?.trim() ?? "";
    if (value !== "") filters[name] = value;
  }
  const config: ReportConfig = { filters };
  const { name, from, to, date } = values.period;
  if (definition.period !== "none") {
    if (name !== "custom") config.period = { name };
    else if (definition.period === "as_of") config.period = { name, date };
    else config.period = { name, start_date: from, end_date: to };
  }
  if (definition.compare_on !== null && values.compare !== "") config.compare = values.compare;
  return config;
}

/** The dates a run covers, as the server resolved them; a report as of a day has only `to`. */
export function reportRunDates(run: CatalogRun): { from?: string; to?: string } {
  const read = (name: string) => {
    const value = run.filters[name];
    return typeof value === "string" ? value : undefined;
  };
  return { from: read("start_date"), to: read("end_date") ?? read("as_of") };
}

/** The downloaded file's name hint, as the server names it: `fees-collection-by-day-…`. */
export function reportFilename(key: string, run: CatalogRun, format: ReportFormat): string {
  const { from, to } = reportRunDates(run);
  const name = key.replaceAll(".", "-");
  const days = [from, to].filter((day) => day !== undefined).join("-to-");
  return `${days === "" ? name : `${name}-${days}`}.${format}`;
}

/** The server's reasons a run was refused, by form field; `noTerm` words the refusal of a named
 * term or session the school's calendar does not have. */
export function reportFieldErrors(
  definition: ReportDefinition,
  error: unknown,
  noTerm: string,
): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  if (error.code === "no_matching_term") return { [REPORT_PERIOD_FIELD]: noTerm };
  const known = new Set([
    REPORT_PERIOD_FIELD,
    REPORT_COMPARE_FIELD,
    ...definition.filters.map(({ name }) => reportFilterField(name)),
  ]);
  return Object.fromEntries(
    Object.entries(error.fieldErrors()).filter(([field]) => known.has(field)),
  );
}
