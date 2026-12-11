import { FILTER_ALL } from "@/lib/constants";
import type { EnquirySource, EnquiryStatus } from "./enquiries-type";

/** The enquiries' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const ENQUIRIES_RESOURCE = "enquiries";

/** Every status and source, keyed so the compiler checks each set against its generated enum. */
const ENQUIRY_STATUS_SET: Record<EnquiryStatus, true> = {
  new: true,
  contacted: true,
  converted: true,
  closed: true,
};
export const ENQUIRY_STATUSES = Object.keys(ENQUIRY_STATUS_SET) as EnquiryStatus[];

const ENQUIRY_SOURCE_SET: Record<EnquirySource, true> = {
  website: true,
  walk_in: true,
  phone: true,
  referral: true,
  event: true,
  other: true,
};
export const ENQUIRY_SOURCES = Object.keys(ENQUIRY_SOURCE_SET) as EnquirySource[];

/** Captured at the front desk unless the receptionist says otherwise. */
export const DEFAULT_ENQUIRY_SOURCE: EnquirySource = "walk_in";

/** The statuses an enquiry can still be worked (converted, merged, closed) in; a converted or
 * closed one refuses edits (422). */
export const ENQUIRY_OPEN_STATUSES: readonly EnquiryStatus[] = ["new", "contacted"];

/** `Enquiry`'s column lengths (`apps/api/apps/admissions/models.py`). */
export const ENQUIRY_NAME_MAX = 160;
export const ENQUIRY_PHONE_MAX = 30;
export const ENQUIRY_EMAIL_MAX = 160;
export const ENQUIRY_CLOSED_REASON_MAX = 160;

/** Column id -> `EnquiryViewSet.ordering_fields`. */
export const ENQUIRIES_SORT_FIELD: Readonly<Record<string, string>> = {
  enquirer_name: "enquirer_name",
  created_at: "created_at",
  status: "status",
};
export const ENQUIRIES_SORTABLE_IDS = Object.keys(ENQUIRIES_SORT_FIELD);
/** The API's own default order: the newest enquiry first. */
export const ENQUIRIES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

/** The table's row-actions column id: hidden for a viewer with no enquiry action. */
export const ENQUIRIES_ACTIONS_COLUMN_ID = "actions";

const ENQUIRY_STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...ENQUIRY_STATUSES];
const ENQUIRY_SOURCE_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...ENQUIRY_SOURCES];

/** The list's URL filters (`useDataGridUrlState`). */
export const ENQUIRIES_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => ENQUIRY_STATUS_FILTER_VALUES.includes(value),
  },
  source: {
    default: FILTER_ALL,
    isValid: (value: string) => ENQUIRY_SOURCE_FILTER_VALUES.includes(value),
  },
};

/** The URL key that opens one enquiry's detail over the list (`?enquiry=<id>`); the duplicate
 * warning links to it. */
export const ENQUIRY_DETAIL_URL_KEY = "enquiry";

/** The capture form's fields a server error may name. */
export const ENQUIRY_ERROR_FIELDS = [
  "enquirer_name",
  "phone",
  "email",
  "child_name",
  "class_id",
  "source",
  "message",
] as const;
