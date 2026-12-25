import { z } from "zod";
import { isWholeNumberInRange } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import {
  LIBRARY_NUMBER_BOUNDS,
  NUMBER_PATTERN_MAX,
  REMINDER_DAY_BOUNDS,
  REMINDERS_MAX,
  type LibraryNumberSetting,
} from "./library-settings-constant";
import { isPositiveAmount, splitReminderDays } from "./library-settings-helper";

/** The library settings form's schema, with the API's own field names and bounds. */

export type LibrarySettingsFormMessages = Record<
  "rateInvalid" | "limitInvalid" | "remindersInvalid" | "patternInvalid",
  string
> & { wholeNumber: (bounds: { min: number; max: number }) => string };

/** Every value is a string: a cleared number input reads as NaN, and an amount must keep the
 * digits that were typed. */
export function createLibrarySettingsFormSchema(messages: LibrarySettingsFormMessages) {
  const wholeNumber = (field: LibraryNumberSetting) => {
    const { min, max } = LIBRARY_NUMBER_BOUNDS[field];
    return z
      .string()
      .refine((value) => isWholeNumberInRange(value, min, max), messages.wholeNumber({ min, max }));
  };
  const limit = z
    .string()
    .refine((value) => value.trim() === "" || isPositiveAmount(value), messages.limitInvalid);
  const pattern = z
    .string()
    .trim()
    .max(NUMBER_PATTERN_MAX, messages.patternInvalid)
    .regex(Regex.LIBRARY_NUMBER_PATTERN, messages.patternInvalid);

  return z.object({
    student_max_books: wholeNumber("student_max_books"),
    staff_max_books: wholeNumber("staff_max_books"),
    student_loan_days: wholeNumber("student_loan_days"),
    staff_loan_days: wholeNumber("staff_loan_days"),
    max_renewals: wholeNumber("max_renewals"),
    overdue_rate_per_day: z
      .string()
      .refine((value) => Regex.MONEY_AMOUNT.test(value.trim()), messages.rateInvalid),
    grace_days: wholeNumber("grace_days"),
    overdue_fine_cap: limit,
    blocking_threshold: limit,
    reminder_days_before: z.string().refine((value) => {
      const days = splitReminderDays(value);
      const { min, max } = REMINDER_DAY_BOUNDS;
      return days.length <= REMINDERS_MAX && days.every((d) => isWholeNumberInRange(d, min, max));
    }, messages.remindersInvalid),
    /** `""` for no fee head. */
    fine_fee_head_id: z.string(),
    accession_pattern: pattern,
    member_no_pattern: pattern,
  });
}

export type LibrarySettingsFormValues = z.infer<ReturnType<typeof createLibrarySettingsFormSchema>>;
