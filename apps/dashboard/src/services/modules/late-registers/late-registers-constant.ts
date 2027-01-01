import {
  CORRECTIONS_PAGE_SIZE,
  CORRECTIONS_URL_FILTERS,
} from "@/services/modules/attendance-corrections/attendance-corrections-constant";

/** The late-registers module's constants. */

/** The query-key module every late-register read lives under. */
export const LATE_REGISTERS_QUERY_MODULE = "late-registers";
export const LATE_REGISTERS_LIST_RESOURCE = "list";
export const LATE_REGISTERS_DETAIL_RESOURCE = "register";

export const LATE_REGISTERS_PAGE_SIZE = CORRECTIONS_PAGE_SIZE;

/** Newest request first. */
export const LATE_REGISTERS_ORDERING = "-created_at";

/** The queue's URL filters: the corrections queue's, without whose row it is. */
export const LATE_REGISTERS_URL_FILTERS = {
  status: CORRECTIONS_URL_FILTERS.status,
  mine: CORRECTIONS_URL_FILTERS.mine,
};

export const LATE_REGISTERS_ACTIONS_COLUMN_ID = "actions";

/** The Corrections screen's view key: blank is the corrections to saved records. */
export const CORRECTIONS_VIEW_KEY = "view";
export const CORRECTIONS_VIEW_RECORDS = "records";
export const CORRECTIONS_VIEW_LATE = "late";

/** `LateRegister.reason`'s `max_length`. */
export const LATE_REGISTER_REASON_MAX_LENGTH = 500;
/** The send dialog's one input: a server error on any other field is its own message. */
export const LATE_REGISTER_ERROR_FIELDS = ["reason"] as const;
