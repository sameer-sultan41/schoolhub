"use client";

import { useEffect, useMemo, useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useUrlParams, type UrlParamUpdates } from "@/hooks/use-url-params";
import { LIST_URL_KEYS, SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import type { CatalogFormValues, ReportDefinition } from "@/services";
import { DEFAULT_REPORT_PERIOD } from "@/services/modules/reporting/catalog/catalog-constant";
import { readReportFormValues } from "@/services/modules/reporting/catalog/catalog-helper";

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

function toUrl(definition: ReportDefinition, values: CatalogFormValues): UrlParamUpdates {
  const { name, from, to, date } = values.period;
  const isRange = name === "custom" && definition.period === "range";
  const isDay = name === "custom" && definition.period === "as_of";
  const updates: UrlParamUpdates = {
    [PERIOD_KEYS.name]: name === DEFAULT_REPORT_PERIOD[definition.period] ? null : name,
    [PERIOD_KEYS.from]: (isRange && from) || null,
    [PERIOD_KEYS.to]: (isRange && to) || null,
    [PERIOD_KEYS.date]: (isDay && date) || null,
    [COMPARE_KEY]: values.compare || null,
  };
  for (const filter of definition.filters) {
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
  const settledKey = useDebouncedValue(valuesKey, SEARCH_DEBOUNCE_MS);

  const [syncedKey, setSyncedKey] = useState(appliedKey);
  if (appliedKey !== syncedKey) {
    setSyncedKey(appliedKey);
    // The form's own write landing equals what it last settled on; anything else is from outside.
    if (appliedKey !== settledKey) setValues(applied);
  }

  // Depends only on the settled values: a change from outside must not be written over.
  useEffect(() => {
    const live = readUrl(definition, new URLSearchParams(window.location.search));
    if (JSON.stringify(toUrl(definition, live)) === settledKey) return;
    setParams({
      ...(JSON.parse(settledKey) as UrlParamUpdates),
      [LIST_URL_KEYS.page]: null,
    });
  }, [definition, settledKey, setParams]);

  return { values, setValues, applied, isSettling: valuesKey !== appliedKey };
}
