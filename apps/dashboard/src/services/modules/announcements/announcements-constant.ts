import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type {
  AnnouncementStatus,
  AnnouncementsQuery,
  CommunicationAudienceType,
} from "./announcements-type";

/** The announcements module's constants. */

export const ANNOUNCEMENTS_QUERY_MODULE = "announcements";
export const ANNOUNCEMENTS_LIST_RESOURCE = "list";
export const ANNOUNCEMENT_DETAIL_RESOURCE = "detail";
export const ANNOUNCEMENTS_PAGE_SIZE = 25;

/** The model's `title` length (`Announcement.title`, `max_length=200`). */
export const ANNOUNCEMENT_TITLE_MAX = 200;

/** Every status, keyed so the compiler checks the set against the generated enum (L32). */
const ANNOUNCEMENT_STATUSES_SET: Record<AnnouncementStatus, true> = {
  draft: true,
  scheduled: true,
  published: true,
  archived: true,
};
export const ANNOUNCEMENT_STATUSES = Object.keys(ANNOUNCEMENT_STATUSES_SET) as AnnouncementStatus[];

/** Edit is allowed on these (`services/edit.py`'s `EDITABLE_STATUSES`); delete on a draft only. */
export const ANNOUNCEMENT_EDITABLE_STATUSES: readonly AnnouncementStatus[] = ["draft", "scheduled"];
export const ANNOUNCEMENT_DELETABLE_STATUS: AnnouncementStatus = "draft";
/** `:publish` refuses only an already published row; an archived one is read-only here too. */
export const ANNOUNCEMENT_UNPUBLISHABLE_STATUSES: readonly AnnouncementStatus[] = [
  "published",
  "archived",
];

/** camelCase query key -> the list's query param. */
export const ANNOUNCEMENTS_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof AnnouncementsQuery, string]
> = [
  ["status", "status"],
  ["audienceType", "audience_type"],
  ["campusId", "campus_id"],
  ["search", "search"],
  ["ordering", "ordering"],
  ["cursor", "cursor"],
  ["pageSize", "page_size"],
];

/** Column id -> the `?ordering=` field `/announcements` accepts. */
export const ANNOUNCEMENTS_SORT_FIELD: Record<string, string> = {
  created_at: "created_at",
  publish_at: "publish_at",
};
export const ANNOUNCEMENTS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

/** The audience types a filter may name: the generated enum, `custom` included (rows made
 * elsewhere can carry it). */
const AUDIENCE_TYPES_SET: Record<CommunicationAudienceType, true> = {
  all: true,
  staff: true,
  students: true,
  guardians: true,
  class: true,
  section: true,
  custom: true,
};
export const COMMUNICATION_AUDIENCE_TYPES = Object.keys(
  AUDIENCE_TYPES_SET,
) as CommunicationAudienceType[];

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...ANNOUNCEMENT_STATUSES];
/**
 * The audience filter's URL value for the `all` audience (Everyone): `all` itself is the list
 * filters' "no filter" sentinel (`FILTER_ALL`), so the Everyone audience needs a name of its own.
 */
export const AUDIENCE_FILTER_EVERYONE = "everyone";
/** The audience filter's values, in the enum's order; `""` is any audience. */
export const AUDIENCE_FILTER_OPTIONS: readonly string[] = COMMUNICATION_AUDIENCE_TYPES.map(
  (type) => (type === "all" ? AUDIENCE_FILTER_EVERYONE : type),
);
const AUDIENCE_FILTER_VALUES: readonly string[] = ["", ...AUDIENCE_FILTER_OPTIONS];

/** The directory's URL filters (`useDataGridUrlState`); `id` opens one announcement's sheet. */
export const ANNOUNCEMENTS_URL_FILTERS = {
  status: { default: FILTER_ALL, isValid: (value: string) => STATUS_FILTER_VALUES.includes(value) },
  audience_type: {
    default: "",
    isValid: (value: string) => AUDIENCE_FILTER_VALUES.includes(value),
  },
  campus_id: { default: "", isValid: (value: string) => value === "" || isUuid(value) },
};

/** The form's fields that have an input: a server error on any other folds into its message. */
export const ANNOUNCEMENT_ERROR_FIELDS = [
  "title",
  "body",
  "audience_type",
  "class_ids",
  "section_ids",
  "campus_id",
  "expires_at",
  "show_on_website",
  "is_emergency",
] as const;
