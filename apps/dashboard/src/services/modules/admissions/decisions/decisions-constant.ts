import { FILTER_ALL } from "@/lib/constants";
import type { AdmissionDecisionOutcome, AdmissionDecisionStatus } from "./decisions-type";

/** The admission decisions' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const DECISIONS_RESOURCE = "decisions";

/** Every outcome and status, keyed so the compiler checks each set against its enum. */
const OUTCOME_SET: Record<AdmissionDecisionOutcome, true> = {
  accepted: true,
  rejected: true,
  waitlisted: true,
};
export const DECISION_OUTCOMES = Object.keys(OUTCOME_SET) as AdmissionDecisionOutcome[];

const DECISION_STATUS_SET: Record<AdmissionDecisionStatus, true> = {
  pending_approval: true,
  approved: true,
  returned: true,
  superseded: true,
};
export const DECISION_STATUSES = Object.keys(DECISION_STATUS_SET) as AdmissionDecisionStatus[];

/** `ReturnDecision.comment` is capped at 2000 on the server. The seat override reason has no cap
 * there, so the form sets none. */
export const DECISION_COMMENT_MAX = 2000;

/** The enroll dialog's guardian-candidates read, under `ADMISSIONS_QUERY_MODULE`. */
export const GUARDIAN_CANDIDATES_RESOURCE = "guardian-candidates";

/** The guardian select's value for "add a new guardian", beside the candidates' ids. */
export const NEW_GUARDIAN_CHOICE = "__new__";

/** The API error codes the enrol and approve dialogs answer with a next step. */
export const SEAT_TARGET_EXCEEDED_CODE = "seat_target_exceeded";
export const DUPLICATE_STUDENT_CODE = "duplicate_student";

/** Refusals that say the step already happened, so a retry after a lost response is done. */
export const ALREADY_ENROLLED_CODE = "already_enrolled";
export const OFFER_ALREADY_CONFIRMED_CODE = "offer_already_confirmed";

const DECISION_STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...DECISION_STATUSES];

/** The queue's URL filters (`useDataGridUrlState`). */
export const DECISIONS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => DECISION_STATUS_FILTER_VALUES.includes(value),
  },
};

/** The queue has no sortable columns: the server's order (newest first) stands. */
export const DECISIONS_NO_SORT: readonly string[] = [];
