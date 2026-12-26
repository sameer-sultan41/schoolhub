import { FILTER_ALL } from "@/lib/constants";
import { Regex } from "@/lib/regex";

import type { ApplicationStatus } from "./applications-type";

/** The applications' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const APPLICATIONS_RESOURCE = "applications";

/** Every status in funnel order (D8), keyed so the compiler checks the set against the enum. */
const APPLICATION_STATUS_SET: Record<ApplicationStatus, true> = {
  draft: true,
  submitted: true,
  under_review: true,
  documents_pending: true,
  interview_scheduled: true,
  decision_pending: true,
  accepted: true,
  rejected: true,
  waitlisted: true,
  withdrawn: true,
  enrolled: true,
  offer_lapsed: true,
};
export const APPLICATION_STATUSES = Object.keys(APPLICATION_STATUS_SET) as ApplicationStatus[];

/** `Application`'s column lengths. */
export const APPLICATION_NAME_MAX = 160;
export const APPLICATION_PHONE_MAX = 30;
export const APPLICATION_EMAIL_MAX = 160;

/** `meta.duplicates` on a `:submit` response. */
export const SUBMIT_DUPLICATES_META_KEY = "duplicates";

/** `SubmitApplication.override_reason`'s length. */
export const APPLICATION_OVERRIDE_REASON_MAX = 500;

/** The fields a server refusal on a late `:submit` may name. */
export const APPLICATION_OVERRIDE_ERROR_FIELDS = ["override_reason"] as const;

/** `WithdrawApplication.reason`'s length. */
export const APPLICATION_WITHDRAW_REASON_MAX = 500;

/** The fields a server refusal on `:withdraw` may name. */
export const APPLICATION_WITHDRAW_ERROR_FIELDS = ["reason"] as const;

/** Column id -> `ApplicationViewSet.ordering_fields`. */
export const APPLICATIONS_SORT_FIELD: Readonly<Record<string, string>> = {
  application_no: "application_no",
  applicant_name: "applicant_name",
  status: "status",
  submitted_at: "submitted_at",
};
export const APPLICATIONS_SORTABLE_IDS = Object.keys(APPLICATIONS_SORT_FIELD);
/** Newest submissions first. */
export const APPLICATIONS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "submitted_at", desc: true },
];

/** The table's row-actions column id. */
export const APPLICATIONS_ACTIONS_COLUMN_ID = "actions";

/** The table's columns a viewer may hide, by id, in order. */
export const APPLICATION_COLUMN_IDS = {
  number: "application_no",
  applicant: "applicant_name",
  guardian: "guardian",
  status: "status",
  submittedAt: "submitted_at",
} as const;
export const APPLICATIONS_HIDEABLE_IDS: readonly string[] = Object.values(APPLICATION_COLUMN_IDS);

const APPLICATION_STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...APPLICATION_STATUSES];

/** The list's URL filters (`useDataGridUrlState`). */
export const APPLICATIONS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => APPLICATION_STATUS_FILTER_VALUES.includes(value),
  },
  campaign: {
    default: FILTER_ALL,
    isValid: (value: string) => value === FILTER_ALL || Regex.UUID.test(value),
  },
};

/** The status an interview can be booked from (`interviews/services.py`: `under_review` only).
 * Typed against the generated enum so a rename fails the build. */
export const INTERVIEW_BOOKABLE_STATUS: ApplicationStatus = "under_review";

/** The most pages `fetchBookableApplications` reads: a bound against a runaway loop. */
export const BOOKABLE_APPLICATIONS_MAX_PAGES = 20;
