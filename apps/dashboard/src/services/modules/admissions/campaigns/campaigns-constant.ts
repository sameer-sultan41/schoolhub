import { MAX_PAGE_SIZE } from "@schoolhub/api-client";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { AdmissionCampaignQuery, AdmissionCampaignStatus } from "./campaigns-type";

/** The admission campaigns' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const CAMPAIGNS_RESOURCE = "campaigns";

/** Every campaign a filter lists: one full page, as a school runs few. */
export const ALL_CAMPAIGNS_QUERY = {
  pageSize: MAX_PAGE_SIZE,
} as const satisfies AdmissionCampaignQuery;

/** The open campaigns a picker lists (convert a lead): one full page, as a school runs few. */
export const OPEN_CAMPAIGNS_QUERY = {
  status: "open",
  pageSize: MAX_PAGE_SIZE,
} as const satisfies AdmissionCampaignQuery;

/** Every campaign status, keyed so the compiler checks the set against the generated enum. */
const CAMPAIGN_STATUS_SET: Record<AdmissionCampaignStatus, true> = {
  draft: true,
  open: true,
  closed: true,
  archived: true,
};
export const CAMPAIGN_STATUSES = Object.keys(CAMPAIGN_STATUS_SET) as AdmissionCampaignStatus[];

/** The statuses a campaign can still be edited, published or closed in; the API refuses a
 * closed or archived one (422, `campaigns/services.py`). */
export const CAMPAIGN_LIVE_STATUSES: readonly AdmissionCampaignStatus[] = ["draft", "open"];

/** `AdmissionCampaign.name`'s column length. */
export const CAMPAIGN_NAME_MAX = 160;

/** Column id -> `AdmissionCampaignViewSet.ordering_fields`. */
export const CAMPAIGNS_SORT_FIELD: Readonly<Record<string, string>> = {
  name: "name",
  start_date: "start_date",
  end_date: "end_date",
  status: "status",
};
export const CAMPAIGNS_SORTABLE_IDS = Object.keys(CAMPAIGNS_SORT_FIELD);
/** The API's own default order: the latest campaign first. */
export const CAMPAIGNS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "start_date", desc: true },
];

/** The table's row-actions column id: hidden for a viewer with no campaign action. */
export const CAMPAIGNS_ACTIONS_COLUMN_ID = "actions";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...CAMPAIGN_STATUSES];

/** The list's URL filters (`useDataGridUrlState`). */
export const CAMPAIGNS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  session: { default: "", isValid: isUuid },
};

/** The form's top-level fields a server error may name; the form builder's per-field paths
 * (`form_schema.fields.<n>.key`) are added for the rows on screen (`campaignErrorFields`). */
export const CAMPAIGN_ERROR_FIELDS = [
  "name",
  "academic_session_id",
  "campus_id",
  "target_class_ids",
  "start_date",
  "end_date",
  "seats_target",
  "application_fee",
  "description",
  "required_documents",
  "form_schema.fields",
] as const;

/** The builder row's inputs a server error may name. */
export const CAMPAIGN_FORM_FIELD_ERROR_KEYS = ["key", "label", "type", "options"] as const;
