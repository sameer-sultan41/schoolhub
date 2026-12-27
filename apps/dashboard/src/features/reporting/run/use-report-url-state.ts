"use client";

import { useEffect, useMemo, useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useUrlParams } from "@/hooks/use-url-params";
import { LIST_URL_KEYS, SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import type { CatalogFormValues, ReportDefinition } from "@/services";
import { reportFormIssues } from "@/services/modules/reporting/catalog/catalog-helper";
import { readUrl, toUrl, urlUpdates } from "./report-url";

/** Equal for values that make the same address. The unreadable fields count: `toUrl` leaves them
 * out. */
const keyOf = (definition: ReportDefinition, values: CatalogFormValues) =>
  JSON.stringify([toUrl(definition, values), values.unreadable]);

/**
 * A report's filters, period and comparison, kept in the address. `values` is what the form shows
 * at once; `applied` is what the address holds, written once typing pauses, and what runs. A
 * change to the address from outside (Back, a link) is taken into the form.
 */
export function useReportUrlState(definition: ReportDefinition) {
  const { searchParams, setParams } = useUrlParams();
  const applied = useMemo(() => readUrl(definition, searchParams), [definition, searchParams]);
  const [values, setValues] = useState(applied);

  const appliedKey = keyOf(definition, applied);
  const valuesKey = keyOf(definition, values);
  const settled = useDebouncedValue(values, SEARCH_DEBOUNCE_MS);
  const settledKey = keyOf(definition, settled);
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

  // False also just after a change from outside was taken in, which must not be written over.
  const isSettled = settled === values;
  useEffect(() => {
    if (!isSettled || hasInvalidDate) return;
    const params = new URLSearchParams(window.location.search);
    if (keyOf(definition, readUrl(definition, params)) === settledKey) return;
    setParams({ ...urlUpdates(definition, settled, params), [LIST_URL_KEYS.page]: null });
  }, [definition, hasInvalidDate, isSettled, settled, settledKey, setParams]);

  return { values, setValues, applied, isSettling: valuesKey !== appliedKey };
}
