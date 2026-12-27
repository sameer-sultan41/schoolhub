import type { ReportScheduleFrequency } from "./schedules-type";

/** The schedules' constants. Reads live under `SAVED_REPORTING_QUERY_MODULE`. */
export const SCHEDULES_RESOURCE = "schedules";
export const SCHEDULE_RUNS_RESOURCE = "schedule-runs";
export const RECIPIENT_OPTIONS_RESOURCE = "recipient-options";

/** `OPTION_LIMIT` in `schedules/recipients.py`: the most people, and roles, one search lists. */
export const RECIPIENT_OPTION_LIMIT = 50;
/** `REPORT_SCHEDULE_RECIPIENTS`: the most people one schedule sends to. */
export const SCHEDULE_PEOPLE_LIMIT = 50;

const FREQUENCIES: Record<ReportScheduleFrequency, true> = {
  daily: true,
  weekly: true,
  monthly: true,
  term_end: true,
};
export const SCHEDULE_FREQUENCIES = Object.keys(FREQUENCIES) as ReportScheduleFrequency[];

/** The sweep starts schedules on the quarter hour. */
export const SCHEDULE_TIME_STEP_SECONDS = 900;

/** `run_at.weekday` counts from Monday, 0. */
export const SCHEDULE_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
export const SCHEDULE_MONTH_DAYS: readonly number[] = Array.from(
  { length: 31 },
  (_, index) => index + 1,
);
/** The first day of the month that some months do not have. */
export const FIRST_MISSING_MONTH_DAY = 29;

export const SCHEDULES_ACTIONS_COLUMN_ID = "actions";

export const SCHEDULE_OWNERS = ["mine", "others"] as const;
export const SCHEDULE_STATES = ["active", "paused"] as const;

/** The list's URL filters (`useDataGridUrlState`). */
export const SCHEDULES_URL_FILTERS = {
  owner: {
    default: "",
    isValid: (value: string) => SCHEDULE_OWNERS.some((owner) => owner === value),
  },
  state: {
    default: "",
    isValid: (value: string) => SCHEDULE_STATES.some((state) => state === value),
  },
};

/** The form's fields a server error may name, once `scheduleErrorField` has renamed it. */
export const SCHEDULE_ERROR_FIELDS = [
  "frequency",
  "time",
  "weekday",
  "day",
  "format",
  "recipients",
] as const;
