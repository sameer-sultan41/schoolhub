import { Regex } from "@/lib/regex";
import { LIBRARY_SETTING_FIELDS } from "./library-settings-constant";
import type { LibrarySettingsFormValues } from "./library-settings.schema";
import type { LibrarySettingsInput, LibrarySettingsRecord } from "./library-settings-type";

/** The library settings' pure helpers: plain data in, plain data out. */

/** The reminder days typed in one box ("2, 0") as separate entries, blanks dropped. */
export function splitReminderDays(value: string): string[] {
  return value.split(Regex.NUMBER_LIST_SEPARATOR).filter(Boolean);
}

/** A money amount above zero, for a warning or a check; never for arithmetic. */
export function isPositiveAmount(value: string): boolean {
  return Regex.MONEY_AMOUNT.test(value.trim()) && Number(value) > 0;
}

export function settingsToFormValues(settings: LibrarySettingsRecord): LibrarySettingsFormValues {
  return {
    student_max_books: String(settings.student_max_books),
    staff_max_books: String(settings.staff_max_books),
    student_loan_days: String(settings.student_loan_days),
    staff_loan_days: String(settings.staff_loan_days),
    max_renewals: String(settings.max_renewals),
    overdue_rate_per_day: settings.overdue_rate_per_day,
    grace_days: String(settings.grace_days),
    overdue_fine_cap: settings.overdue_fine_cap ?? "",
    blocking_threshold: settings.blocking_threshold ?? "",
    reminder_days_before: settings.reminder_days_before.join(", "),
    fine_fee_head_id: settings.fine_fee_head_id ?? "",
    accession_pattern: settings.accession_pattern,
    member_no_pattern: settings.member_no_pattern,
  };
}

/** The whole form as the API's values: amounts stay strings, a blank limit is null. */
function toSettingsInput(values: LibrarySettingsFormValues): Required<LibrarySettingsInput> {
  return {
    student_max_books: Number(values.student_max_books),
    staff_max_books: Number(values.staff_max_books),
    student_loan_days: Number(values.student_loan_days),
    staff_loan_days: Number(values.staff_loan_days),
    max_renewals: Number(values.max_renewals),
    overdue_rate_per_day: values.overdue_rate_per_day.trim(),
    grace_days: Number(values.grace_days),
    overdue_fine_cap: values.overdue_fine_cap.trim() || null,
    blocking_threshold: values.blocking_threshold.trim() || null,
    reminder_days_before: splitReminderDays(values.reminder_days_before).map(Number),
    fine_fee_head_id: values.fine_fee_head_id || null,
    accession_pattern: values.accession_pattern.trim(),
    member_no_pattern: values.member_no_pattern.trim(),
  };
}

/** Only the settings that differ from `opened`, the ones the form started from: a save never undoes
 * someone else's change to another setting, and a stored fee head that is no longer offered is left
 * as it is. */
export function buildLibrarySettingsChanges(
  values: LibrarySettingsFormValues,
  opened: LibrarySettingsRecord,
): LibrarySettingsInput {
  const before = settingsToFormValues(opened);
  const next = toSettingsInput(values);
  const changes: LibrarySettingsInput = {};
  for (const field of LIBRARY_SETTING_FIELDS) {
    if (values[field].trim() !== before[field]) Object.assign(changes, { [field]: next[field] });
  }
  return changes;
}

/** The settings whose text changed after `submitted` was sent: typed while the save was running. */
export function settingsEditedSince(
  submitted: LibrarySettingsFormValues,
  current: LibrarySettingsFormValues,
): (keyof LibrarySettingsInput)[] {
  return LIBRARY_SETTING_FIELDS.filter(
    (field) => current[field].trim() !== submitted[field].trim(),
  );
}

/** The stored fee head's id when the API no longer offers it (inactive, or fees is off). */
export function unavailableFeeHeadId(settings: LibrarySettingsRecord): string | null {
  const stored = settings.fine_fee_head_id;
  if (!stored || settings.fine_fee_head_options.some((head) => head.id === stored)) return null;
  return stored;
}
