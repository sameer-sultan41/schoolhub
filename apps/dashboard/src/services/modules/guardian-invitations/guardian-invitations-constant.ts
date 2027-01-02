import { isUuid } from "@/lib/helpers";
import type {
  GuardianInvitationPageQuery,
  InvitationOutcome,
  InvitationProblem,
  InvitationState,
} from "./guardian-invitations-type";

/** The bulk portal invitations' constants. The list's queries live under `STUDENTS_QUERY_MODULE`, so
 * an edited student or guardian refreshes them. */

export const GUARDIAN_INVITATIONS_RESOURCE = "guardian-invitations";
export const GUARDIAN_INVITATIONS_SUMMARY_RESOURCE = "guardian-invitations-summary";
/** Its own module, so refreshing the students' lists never polls a finished job again. */
export const PORTAL_INVITATION_JOBS_MODULE = "portal-invitation-jobs";
/** The signed-in user's id is appended: another sign-in in this tab must not find this job. */
export const PORTAL_INVITATION_JOB_STORAGE_PREFIX = "schoolhub:portal-invitations-job:";
export const GUARDIAN_INVITATIONS_ACTIONS_COLUMN_ID = "actions";

/** Without it the API lists no guardians, whatever else the user may do. */
export const GUARDIAN_VIEW_PERMISSION = "students.guardian.view";
export const GUARDIAN_UPDATE_PERMISSION = "students.guardian.update";

/** The most guardians one job takes (`MAX_GUARDIANS_PER_SEND`, `portal_invitations/review.py`). */
export const MAX_GUARDIANS_PER_SEND = 5000;

/** Every state in the order of the tabs, keyed so the compiler checks them. */
const STATE_SET: Record<InvitationState, true> = {
  ready: true,
  resend: true,
  problem: true,
  invited: true,
  active: true,
  inactive: true,
};
export const INVITATION_STATES = Object.keys(STATE_SET) as InvitationState[];
export const DEFAULT_INVITATION_STATE: InvitationState = "ready";

/** States an invitation can be sent in (`SENDABLE`, `portal_invitations/review.py`). */
export const SENDABLE_INVITATION_STATES: readonly InvitationState[] = ["ready", "resend"];

const PROBLEM_SET: Record<InvitationProblem, true> = {
  no_email: true,
  not_eligible: true,
  email_in_use: true,
  email_shared: true,
};
export const INVITATION_PROBLEMS = Object.keys(PROBLEM_SET) as InvitationProblem[];

const OUTCOME_SET: Record<InvitationOutcome, true> = {
  ...PROBLEM_SET,
  changed: true,
  already_invited: true,
  already_active: true,
  inactive: true,
  not_found: true,
  not_delivered: true,
  failed: true,
};
export const INVITATION_OUTCOMES = Object.keys(OUTCOME_SET) as InvitationOutcome[];

const isOneOf = (values: readonly string[]) => (value: string) => values.includes(value);

export const GUARDIAN_INVITATIONS_URL_FILTERS = {
  state: { default: DEFAULT_INVITATION_STATE as string, isValid: isOneOf(INVITATION_STATES) },
  problem: { default: "", isValid: isOneOf(INVITATION_PROBLEMS) },
  campus: { default: "", isValid: isUuid },
  class: { default: "", isValid: isUuid },
  section: { default: "", isValid: isUuid },
};

/** Column id -> `?ordering=` field (`GuardianInvitationViewSet.ordering_fields`). */
export const GUARDIAN_INVITATIONS_SORT_FIELD: Record<string, string> = { guardian: "last_name" };
export const GUARDIAN_INVITATIONS_SORTABLE_IDS = Object.keys(GUARDIAN_INVITATIONS_SORT_FIELD);
export const GUARDIAN_INVITATIONS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "guardian", desc: false },
];

/** A camelCase query key and the list's query param for it. */
export const GUARDIAN_INVITATIONS_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof GuardianInvitationPageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["state", "state"],
  ["problem", "problem"],
  ["campusId", "campus_id"],
  ["classId", "class_id"],
  ["sectionId", "section_id"],
];
