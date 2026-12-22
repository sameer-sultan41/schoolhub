import { FILTER_ALL } from "@/lib/constants";
import type { LeadStage } from "./leads-type";

/** The leads' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const LEADS_RESOURCE = "leads";

/** Every stage in pipeline order, keyed so the compiler checks the set against the enum. */
const LEAD_STAGE_SET: Record<LeadStage, true> = {
  new: true,
  contacted: true,
  engaged: true,
  application_started: true,
  converted: true,
  lost: true,
};
export const LEAD_STAGES = Object.keys(LEAD_STAGE_SET) as LeadStage[];

/** The stages a PATCH may set; `application_started` comes from `:convert` and `converted` from
 * the application's submission (module doc §20). */
export const LEAD_SETTABLE_STAGES: readonly LeadStage[] = ["new", "contacted", "engaged", "lost"];

/** The stage that needs a `lost_reason` (400 without). */
export const LEAD_LOST_STAGE: LeadStage = "lost";

/** The stages `:convert` accepts: it refuses a lost lead (422) and a second conversion (409). */
export const LEAD_CONVERTIBLE_STAGES: readonly LeadStage[] = ["new", "contacted", "engaged"];

/** The stage whose PATCH may move the follow-up only: the lead's stage follows its application. */
export const LEAD_FOLLOW_UP_ONLY_STAGE: LeadStage = "application_started";

/** The stage with nothing left to edit. */
export const LEAD_FINAL_STAGE: LeadStage = "converted";

/** `Lead.lost_reason`'s column length. */
export const LEAD_LOST_REASON_MAX = 160;

/** Column id -> `LeadViewSet.ordering_fields`. */
export const LEADS_SORT_FIELD: Readonly<Record<string, string>> = {
  student_name: "student_name",
  stage: "stage",
  next_follow_up_at: "next_follow_up_at",
};
export const LEADS_SORTABLE_IDS = Object.keys(LEADS_SORT_FIELD);
/** The queue works soonest follow-up first (D4), as the API sorts by default. */
export const LEADS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "next_follow_up_at", desc: false },
];

/** The table's row-actions column id: hidden for a viewer with no lead action. */
export const LEADS_ACTIONS_COLUMN_ID = "actions";

/** The table's columns a viewer may hide, by id, in order. */
export const LEAD_COLUMN_IDS = {
  student: "student_name",
  guardian: "guardian",
  phone: "phone",
  stage: "stage",
  followUp: "next_follow_up_at",
} as const;
export const LEADS_HIDEABLE_IDS: readonly string[] = Object.values(LEAD_COLUMN_IDS);

const LEAD_STAGE_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...LEAD_STAGES];

/** The list's URL filters (`useDataGridUrlState`). */
export const LEADS_URL_FILTERS = {
  stage: {
    default: FILTER_ALL,
    isValid: (value: string) => LEAD_STAGE_FILTER_VALUES.includes(value),
  },
};

/** `POST /leads:import`'s columns (`leads/importing.py`, `IMPORT_COLUMNS`). */
export const LEAD_IMPORT_REQUIRED_COLUMNS = ["guardian_name", "phone", "student_name"] as const;
export const LEAD_IMPORT_OPTIONAL_COLUMNS = ["email", "student_dob", "notes"] as const;

/** `BulkImportDialog`'s sessionStorage prefix for a running lead import. */
export const LEAD_IMPORT_JOB_STORAGE_PREFIX = "schoolhub:leads-import-job:";

/** The stage form's fields a server error may name. */
export const LEAD_STAGE_ERROR_FIELDS = ["stage", "lost_reason", "next_follow_up_at"] as const;

/** The convert form's fields a server error may name: a campaign outside the caller's reach or
 * closed, a class it does not admit, a campus outside `application.create`'s reach. */
export const LEAD_CONVERT_ERROR_FIELDS = [
  "admission_campaign_id",
  "class_id",
  "applicant_dob",
  "campus_id",
] as const;
