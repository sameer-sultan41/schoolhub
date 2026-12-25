import { FINE_HEAD_ID, librarySettings, OLD_HEAD_ID } from "../../__tests__/library-fixtures";
import {
  buildLibrarySettingsChanges,
  isPositiveAmount,
  settingsToFormValues,
  splitReminderDays,
  unavailableFeeHeadId,
} from "../library-settings-helper";
import {
  createLibrarySettingsFormSchema,
  type LibrarySettingsFormValues,
} from "../library-settings.schema";

const schema = createLibrarySettingsFormSchema({
  wholeNumber: ({ min, max }) => `${String(min)}-${String(max)}`,
  rateInvalid: "rate",
  limitInvalid: "limit",
  remindersInvalid: "reminders",
  patternInvalid: "pattern",
});

function isValid(overrides: Partial<LibrarySettingsFormValues>) {
  return schema.safeParse({ ...settingsToFormValues(librarySettings()), ...overrides }).success;
}

describe("library settings helper", () => {
  it("sends nothing for an untouched form, and never the stored inactive fee head", () => {
    const stored = librarySettings({ fine_fee_head_id: OLD_HEAD_ID });
    const values = settingsToFormValues(stored);

    expect(buildLibrarySettingsChanges(values, stored)).toEqual({});
    expect(buildLibrarySettingsChanges({ ...values, grace_days: "2" }, stored)).toEqual({
      grace_days: 2,
    });
  });

  it("keeps amounts strings, and clears a limit and the reminders", () => {
    const stored = librarySettings({ overdue_fine_cap: "50.00", fine_fee_head_id: FINE_HEAD_ID });
    const values = settingsToFormValues(stored);

    expect(
      buildLibrarySettingsChanges(
        {
          ...values,
          overdue_rate_per_day: " 5.50 ",
          overdue_fine_cap: "",
          blocking_threshold: "100",
          reminder_days_before: "",
          fine_fee_head_id: "",
        },
        stored,
      ),
    ).toEqual({
      overdue_rate_per_day: "5.50",
      overdue_fine_cap: null,
      blocking_threshold: "100",
      reminder_days_before: [],
      fine_fee_head_id: null,
    });
  });

  it("reads reminder days with Latin or Urdu commas and spaces", () => {
    expect(splitReminderDays("3, 1،0  7")).toEqual(["3", "1", "0", "7"]);
    expect(splitReminderDays("  ")).toEqual([]);
  });

  it("finds a stored fee head the API no longer offers", () => {
    expect(unavailableFeeHeadId(librarySettings({ fine_fee_head_id: OLD_HEAD_ID }))).toBe(
      OLD_HEAD_ID,
    );
    expect(unavailableFeeHeadId(librarySettings({ fine_fee_head_id: FINE_HEAD_ID }))).toBeNull();
    expect(unavailableFeeHeadId(librarySettings())).toBeNull();
  });

  it("tells an amount above zero from zero, blank and text", () => {
    expect(["0.01", "5"].map(isPositiveAmount)).toEqual([true, true]);
    expect(["0", "0.00", "", "abc", "-1"].some(isPositiveAmount)).toBe(false);
  });
});

describe("library settings schema", () => {
  it.each<[string, Partial<LibrarySettingsFormValues>, boolean]>([
    ["the defaults", {}, true],
    ["100 books", { student_max_books: "100" }, true],
    ["0 books", { student_max_books: "0" }, false],
    ["101 books", { staff_max_books: "101" }, false],
    ["0 loan days", { student_loan_days: "0" }, false],
    ["0 renewals", { max_renewals: "0" }, true],
    ["91 grace days", { grace_days: "91" }, false],
    ["a blank rate", { overdue_rate_per_day: "" }, false],
    ["a zero cap", { overdue_fine_cap: "0" }, false],
    ["the smallest threshold", { blocking_threshold: "0.01" }, true],
    ["five reminders", { reminder_days_before: "30,7,3,1,0" }, true],
    ["six reminders", { reminder_days_before: "30,7,5,3,1,0" }, false],
    ["a reminder 31 days before", { reminder_days_before: "31" }, false],
    ["a pattern with no number", { accession_pattern: "ACC-" }, false],
    ["a pattern with two numbers", { accession_pattern: "{seq:03d}{seq:03d}" }, false],
    ["a pattern with other braces", { member_no_pattern: "{year}-{seq:03d}" }, false],
    ["a 41-character pattern", { member_no_pattern: `${"M".repeat(32)}{seq:03d}` }, false],
  ])("%s is accepted or refused as the API would", (_name, overrides, accepted) => {
    expect(isValid(overrides)).toBe(accepted);
  });
});
