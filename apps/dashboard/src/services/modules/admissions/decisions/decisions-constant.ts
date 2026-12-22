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

export const DECISION_REASON_MAX = 1000;
export const DECISION_COMMENT_MAX = 1000;

/** The guardian select's value for "add a new guardian", beside the candidates' ids. */
export const NEW_GUARDIAN_CHOICE = "__new__";

/** The API error codes the enrol and approve dialogs answer with a next step. */
export const SEAT_TARGET_EXCEEDED_CODE = "seat_target_exceeded";
export const DUPLICATE_STUDENT_CODE = "duplicate_student";
export const ALREADY_ENROLLED_CODE = "already_enrolled";
