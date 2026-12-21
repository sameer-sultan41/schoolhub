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

/** `meta.duplicates` on a `:submit` response. */
export const SUBMIT_DUPLICATES_META_KEY = "duplicates";

/** The D8 transitions the API enforces (`apps/admissions/applications/transitions.py`); it
 * exposes no list, so the client mirrors it. */
export const APPLICATION_TRANSITIONS: Readonly<
  Record<ApplicationStatus, readonly ApplicationStatus[]>
> = {
  draft: ["submitted", "withdrawn"],
  submitted: ["under_review", "withdrawn"],
  under_review: ["documents_pending", "interview_scheduled", "decision_pending", "withdrawn"],
  documents_pending: ["under_review", "withdrawn"],
  interview_scheduled: ["under_review", "withdrawn"],
  decision_pending: ["under_review", "accepted", "rejected", "waitlisted", "withdrawn"],
  accepted: ["enrolled", "offer_lapsed", "withdrawn"],
  rejected: [],
  waitlisted: ["decision_pending", "withdrawn"],
  withdrawn: [],
  enrolled: [],
  offer_lapsed: [],
};

/** The statuses `:review` starts from. */
export const APPLICATION_REVIEWABLE_STATUSES: readonly ApplicationStatus[] = [
  "submitted",
  "documents_pending",
];

/** The applicant's tracking page on the school's subdomain (the token follows in the fragment). */
export const ADMISSIONS_TRACKING_PATH = "/admissions/track";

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

/** The application fields that must be filled before a decision (module doc §11). */
export const APPLICATION_REQUIRED_FIELDS = [
  "applicant_name",
  "applicant_dob",
  "guardian_name",
  "guardian_phone",
  "class_id",
] as const;
