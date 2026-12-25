import type { LibrarySettingsInput } from "./library-settings-type";

/** The library settings' constants. The read lives under `LIBRARY_QUERY_MODULE`. */
export const LIBRARY_SETTINGS_RESOURCE = "settings";
/** The one settings row of a school has no id: a stand-in for `queryKeys.detail`. */
export const LIBRARY_SETTINGS_ID = "current";

/** The whole-number settings' bounds (`INT_BOUNDS`, `apps/api/apps/library/settings/services.py`). */
export const LIBRARY_NUMBER_BOUNDS = {
  student_max_books: { min: 1, max: 100 },
  staff_max_books: { min: 1, max: 100 },
  student_loan_days: { min: 1, max: 366 },
  staff_loan_days: { min: 1, max: 366 },
  max_renewals: { min: 0, max: 50 },
  grace_days: { min: 0, max: 90 },
} as const;
export type LibraryNumberSetting = keyof typeof LIBRARY_NUMBER_BOUNDS;

export const REMINDER_DAY_BOUNDS = { min: 0, max: 30 } as const;
export const REMINDERS_MAX = 5;

export const NUMBER_PATTERN_MAX = 40;
/** Passed to the messages as values: braces in a message are its own syntax. */
export const NUMBER_PATTERN_TOKEN = "{seq:06d}";
export const ACCESSION_PATTERN_EXAMPLE = `ACC-${NUMBER_PATTERN_TOKEN}`;

/** Every setting, keyed so the compiler checks the set against the generated body. */
const SETTING_KEYS: Record<keyof LibrarySettingsInput, true> = {
  student_max_books: true,
  staff_max_books: true,
  student_loan_days: true,
  staff_loan_days: true,
  max_renewals: true,
  overdue_rate_per_day: true,
  grace_days: true,
  overdue_fine_cap: true,
  blocking_threshold: true,
  reminder_days_before: true,
  fine_fee_head_id: true,
  accession_pattern: true,
  member_no_pattern: true,
};
/** The form's fields, all of which a server error may name. */
export const LIBRARY_SETTING_FIELDS = Object.keys(SETTING_KEYS) as (keyof LibrarySettingsInput)[];
