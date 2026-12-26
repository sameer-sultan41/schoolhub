import { FILTER_ALL } from "@/lib/constants";
import type { NoticeStatus, NoticeType } from "./notices-type";

/** The query-key module every notice read lives under; a write or acknowledge invalidates it. */
export const NOTICES_QUERY_MODULE = "notices";
/** The staff directory's and detail's resources under it . */
export const NOTICES_STAFF_RESOURCE = "staff";
/** A recipient's reads: a family's in the portal, a staff member's own (`/my-notices`). */
export const NOTICES_PORTAL_RESOURCE = "portal";
export const NOTICES_RECEIVED_RESOURCE = "received";
export const NOTICES_PAGE_SIZE = 25;

/** The model's `title` length (`Notice.title`, `max_length=200`). */
export const NOTICE_TITLE_MAX = 200;

/** Every status and type, keyed so the compiler checks them against the generated enums (L32). */
const NOTICE_STATUSES_SET: Record<NoticeStatus, true> = {
  draft: true,
  pending_approval: true,
  published: true,
  archived: true,
};
export const NOTICE_STATUSES = Object.keys(NOTICE_STATUSES_SET) as NoticeStatus[];

const NOTICE_TYPES_SET: Record<NoticeType, true> = {
  general: true,
  circular: true,
  event: true,
  urgent: true,
};
export const NOTICE_TYPES = Object.keys(NOTICE_TYPES_SET) as NoticeType[];

/** The statuses each lifecycle action works from (`notices/services/*.py`). */
export const NOTICE_STATUS_EDITABLE: NoticeStatus = "draft";
export const NOTICE_STATUS_SUBMITTABLE: NoticeStatus = "draft";
export const NOTICE_STATUS_PENDING: NoticeStatus = "pending_approval";

/** The acknowledgment filter's URL values. */
export const ACKNOWLEDGMENT_REQUIRED = "required";
export const ACKNOWLEDGMENT_NOT_REQUIRED = "not_required";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...NOTICE_STATUSES];
const TYPE_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...NOTICE_TYPES];
const ACK_FILTER_VALUES: readonly string[] = [
  FILTER_ALL,
  ACKNOWLEDGMENT_REQUIRED,
  ACKNOWLEDGMENT_NOT_REQUIRED,
];

const urlFilters = (statusDefault: string) => ({
  status: {
    default: statusDefault,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  notice_type: {
    default: FILTER_ALL,
    isValid: (value: string) => TYPE_FILTER_VALUES.includes(value),
  },
  acknowledgment: {
    default: FILTER_ALL,
    isValid: (value: string) => ACK_FILTER_VALUES.includes(value),
  },
});

/** The directory's URL filters: every status by default. */
export const NOTICES_URL_FILTERS = urlFilters(FILTER_ALL);
/** An approver who does not author (D6) opens on the queue waiting for them. */
export const NOTICES_APPROVER_URL_FILTERS = urlFilters(NOTICE_STATUS_PENDING);

/** Column id -> the `?ordering=` field `/notices` accepts. */
export const NOTICES_SORT_FIELD: Record<string, string> = {
  created_at: "created_at",
};
export const NOTICES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

/** The form's fields that have an input: a server error on any other folds into its message. */
export const NOTICE_ERROR_FIELDS = [
  "title",
  "body",
  "notice_type",
  "audience_type",
  "class_ids",
  "section_ids",
  "requires_acknowledgment",
  "valid_until",
  "show_on_website",
] as const;
