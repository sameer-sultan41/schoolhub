"use client";

import { useEffect, useMemo, useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useUrlParams, type UrlParamUpdates } from "@/hooks/use-url-params";
import { LIST_URL_KEYS, SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import type { CatalogFormValues, ReportDefinition } from "@/services";
import { DEFAULT_REPORT_PERIOD } from "@/services/modules/reporting/catalog/catalog-constant";
import {
  readReportFormValues,
  REPORT_COMPARE_FIELD,
  REPORT_PERIOD_FIELD,
  reportFilterField,
  reportFormIssues,
} from "@/services/modules/reporting/catalog/catalog-helper";

/** A report's own filter names could be another key of the address (`page`, say). */
const filterKey = (name: string) => `f_${name}`;
const PERIOD_KEYS = { name: "period", from: "from", to: "to", date: "date" } as const;
const COMPARE_KEY = "compare";

function readUrl(definition: ReportDefinition, params: URLSearchParams): CatalogFormValues {
  return readReportFormValues(definition, {
    filter: (name) => params.get(filterKey(name)),
    period: (part) => params.get(PERIOD_KEYS[part]),
    compare: params.get(COMPARE_KEY),
  });
}

/** The address of `values`. A field that could not be read is left out, so writing another field
 * keeps the link's own text and the report stays stopped after a reload. */
function toUrl(definition: ReportDefinition, values: CatalogFormValues): UrlParamUpdates {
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

/**
 * A report's filters, period and comparison, kept in the address. `values` is what the form shows
 * at once; `applied` is what the address holds, written once typing pauses, and what runs. A
 * change to the address from outside (Back, a link) is taken into the form.
 */
export function useReportUrlState(definition: ReportDefinition) {
  const { searchParams, setParams } = useUrlParams();
  const applied = useMemo(() => readUrl(definition, searchParams), [definition, searchParams]);
  const [values, setValues] = useState(applied);

  const appliedKey = JSON.stringify(toUrl(definition, applied));
  const valuesKey = JSON.stringify(toUrl(definition, values));
  const settled = useDebouncedValue(values, SEARCH_DEBOUNCE_MS);
  const settledKey = JSON.stringify(toUrl(definition, settled));
  // The address could not give such a date back, so it waits in the form until it is corrected.
  const hasInvalidDate = Object.values(reportFormIssues(definition, settled)).some(
    ({ code }) => code === "dateInvalid",
  );

  const [syncedKey, setSyncedKey] = useState(appliedKey);
  if (appliedKey !== syncedKey) {
    setSyncedKey(appliedKey);
    // The form's own write landing equals what it last settled on; anything else is from outside.
    if (appliedKey !== settledKey) setValues(applied);
  }

  // Depends only on the settled values: a change from outside must not be written over.
  useEffect(() => {
    if (hasInvalidDate) return;
    const live = readUrl(definition, new URLSearchParams(window.location.search));
    if (JSON.stringify(toUrl(definition, live)) === settledKey) return;
    setParams({
      ...(JSON.parse(settledKey) as UrlParamUpdates),
      [LIST_URL_KEYS.page]: null,
    });
  }, [definition, hasInvalidDate, settledKey, setParams]);

  return { values, setValues, applied, isSettling: valuesKey !== appliedKey };
}
