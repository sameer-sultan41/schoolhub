import type { SavedReportVisibility } from "./saved-reports-type";

/** The saved reports' constants. Reads live under `SAVED_REPORTING_QUERY_MODULE`. */
export const SAVED_REPORTS_RESOURCE = "saved-reports";
export const SAVED_REPORT_ROLES_RESOURCE = "saved-report-roles";

/** `NAME_MAX_LENGTH` in `apps/api/apps/reporting_analytics/models.py`. */
export const SAVED_REPORT_NAME_MAX = 150;

const VISIBILITIES: Record<SavedReportVisibility, true> = {
  private: true,
  role: true,
  tenant: true,
};
export const SAVED_REPORT_VISIBILITIES = Object.keys(VISIBILITIES) as SavedReportVisibility[];

/** Column id -> `SavedReportViewSet.ordering_fields`. */
export const SAVED_REPORTS_SORT_FIELD: Readonly<Record<string, string>> = {
  name: "name",
  created: "created_at",
};
export const SAVED_REPORTS_SORTABLE_IDS = Object.keys(SAVED_REPORTS_SORT_FIELD);
export const SAVED_REPORTS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];

export const SAVED_REPORTS_ACTIONS_COLUMN_ID = "actions";

export const SAVED_REPORT_OWNERS = ["mine", "shared"] as const;

/** The list's URL filters (`useDataGridUrlState`). */
export const SAVED_REPORTS_URL_FILTERS = {
  owner: {
    default: "",
    isValid: (value: string) => SAVED_REPORT_OWNERS.some((owner) => owner === value),
  },
};

/** The form's fields a server error may name; any other is the form's message. */
export const SAVED_REPORT_ERROR_FIELDS = ["name", "visibility", "shared_role_id"] as const;
