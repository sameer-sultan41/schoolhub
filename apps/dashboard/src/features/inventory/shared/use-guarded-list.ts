"use client";

import { useState } from "react";
import type { FieldValues } from "react-hook-form";

import { useFreshForm, type FreshFormOptions } from "./use-fresh-form";

export interface GuardedListOptions<TValues extends FieldValues, TRecord> extends FreshFormOptions<
  TValues,
  TRecord
> {
  /** The form's fields that hold the list and what is saved with it. */
  listFields: readonly (keyof TValues)[];
  hasSameList: (before: TRecord, now: TRecord) => boolean;
  /** `started` with the list of `saved`. */
  withSavedList: (started: TRecord, saved: TRecord) => TRecord;
}

export interface GuardedList<TRecord> {
  /** What the form started from. An update is built against it, so it undoes nobody's change. */
  baseline: TRecord | undefined;
  /** Set while another user's list replaced the one an edited form started from: takes theirs and
   * keeps every other edit. Hold Save until then. */
  loadSavedList?: () => void;
}

/** `useFreshForm` for a form that sends a whole list: an edit of the old list would undo a new one. */
export function useGuardedList<TValues extends FieldValues, TRecord>({
  form,
  record,
  toValues,
  listFields,
  hasSameList,
  withSavedList,
}: GuardedListOptions<TValues, TRecord>): GuardedList<TRecord> {
  const [baseline, setBaseline] = useState<TRecord | undefined>(record);
  useFreshForm({ form, record, toValues });
  const { isDirty } = form.formState;
  // It follows a refetch only while the form is untouched: past that, another user's change would
  // look like an edit made here.
  if (!isDirty && baseline !== record) setBaseline(record);

  if (!isDirty || baseline === undefined || record === undefined) return { baseline };
  if (hasSameList(baseline, record)) return { baseline };

  return {
    baseline,
    loadSavedList: () => {
      const next = withSavedList(baseline, record);
      const started = toValues(next);
      const edited = { ...form.getValues() };
      for (const field of listFields) edited[field] = started[field];
      setBaseline(next);
      form.reset(started);
      form.reset(edited, { keepDefaultValues: true });
    },
  };
}
