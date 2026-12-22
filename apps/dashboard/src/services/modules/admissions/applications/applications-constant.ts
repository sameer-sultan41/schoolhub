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
