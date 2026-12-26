"use client";

import { useEffect, useMemo, useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useUrlParams, type UrlParamUpdates } from "@/hooks/use-url-params";
import { LIST_URL_KEYS, SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import type { ReportDefinition } from "@/services";
import { reportFormIssues } from "@/services/modules/reporting/catalog/catalog-helper";
import { readUrl, toUrl } from "./report-url";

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
