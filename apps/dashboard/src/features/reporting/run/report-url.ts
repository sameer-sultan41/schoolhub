import { reportPath } from "@/config/paths";
import type { UrlParamUpdates } from "@/hooks/use-url-params";
import type { CatalogFormValues, ReportConfig, ReportDefinition } from "@/services";
import { DEFAULT_REPORT_PERIOD } from "@/services/modules/reporting/catalog/catalog-constant";
import {
  readReportFormValues,
  REPORT_COMPARE_FIELD,
  REPORT_PERIOD_FIELD,
  reportFilterField,
} from "@/services/modules/reporting/catalog/catalog-helper";

/** How a report's filters, period and comparison are written in its page's address. */

/** A report's own filter names could be another key of the address (`page`, say). */
const FILTER_PREFIX = "f_";
const filterKey = (name: string) => `${FILTER_PREFIX}${name}`;
const filterNames = (params: URLSearchParams) =>
  [...new Set(params.keys())]
    .filter((key) => key.startsWith(FILTER_PREFIX))
    .map((key) => key.slice(FILTER_PREFIX.length));
const PERIOD_KEYS = { name: "period", from: "from", to: "to", date: "date" } as const;
const COMPARE_KEY = "compare";

export function readUrl(definition: ReportDefinition, params: URLSearchParams): CatalogFormValues {
  return readReportFormValues(definition, {
    filterNames: filterNames(params),
    filter: (name) => params.get(filterKey(name)),
    period: (part) => params.get(PERIOD_KEYS[part]),
    compare: params.get(COMPARE_KEY),
  });
}

/** The address of `values`. A field that could not be read is left out, so writing another field
 * keeps the link's own text and the report stays stopped after a reload. */
export function toUrl(definition: ReportDefinition, values: CatalogFormValues): UrlParamUpdates {
  const isRead = (field: string) => !values.unreadable.includes(field);
  const { name, from, to, date } = values.period;
  const isRange = name === "custom" && definition.period === "range";
  const isDay = name === "custom" && definition.period === "as_of";
  const updates: UrlParamUpdates = {};
  if (isRead(REPORT_PERIOD_FIELD)) {
    updates[PERIOD_KEYS.name] = name === DEFAULT_REPORT_PERIOD[definition.period] ? null : name;
    updates[PERIOD_KEYS.from] = (isRange && from) || null;
    updates[PERIOD_KEYS.to] = (isRange && to) || null;
    updates[PERIOD_KEYS.date] = (isDay && date) || null;
  }
  if (isRead(REPORT_COMPARE_FIELD)) updates[COMPARE_KEY] = values.compare || null;
  for (const filter of definition.filters) {
    if (!isRead(reportFilterField(filter.name))) continue;
    updates[filterKey(filter.name)] = values.filters[filter.name]?.trim() || null;
  }
  return updates;
}

/** What turns the address `params` into that of `values`. A filter the report does not have goes
 * once it is no longer among the unreadable ones. */
export function urlUpdates(
  definition: ReportDefinition,
  values: CatalogFormValues,
  params: URLSearchParams,
): UrlParamUpdates {
  const updates: UrlParamUpdates = {};
  for (const name of filterNames(params)) {
    if (!values.unreadable.includes(reportFilterField(name))) updates[filterKey(name)] = null;
  }
  return { ...updates, ...toUrl(definition, values) };
}

/** The report's page with `config` filled in. It is written as it was stored: the page reads it
 * against the report as it is now, and flags a value that no longer fits. A blank period says that
 * none was stored, so a report that has one since asks for it. */
export function reportConfigPath(reportKey: string, config: ReportConfig): string {
  const { filters = {}, period, compare } = config;
  const params = new URLSearchParams();
  const write = (key: string, value: string | null | undefined) => {
    if (value) params.set(key, value);
  };
  for (const [name, value] of Object.entries(filters)) write(filterKey(name), value);
  params.set(PERIOD_KEYS.name, period?.name ?? "");
  write(PERIOD_KEYS.from, period?.start_date);
  write(PERIOD_KEYS.to, period?.end_date);
  write(PERIOD_KEYS.date, period?.date);
  write(COMPARE_KEY, compare);
  return `${reportPath(reportKey)}?${params.toString()}`;
}
