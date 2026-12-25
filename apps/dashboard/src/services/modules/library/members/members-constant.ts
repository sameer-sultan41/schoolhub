import { FILTER_ALL } from "@/lib/constants";
import type { LibraryMemberQuery, LibraryMemberStatus, LibraryMemberType } from "./members-type";

/** The library members' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const MEMBERS_RESOURCE = "members";

/** The column's length (`LibraryMember`, `apps/api/apps/library/models.py`). */
export const MEMBER_NO_MAX = 50;

export const MEMBER_QUERY_FIELDS: ReadonlyArray<readonly [keyof LibraryMemberQuery, string]> = [
  ["memberType", "member_type"],
  ["status", "status"],
  ["memberNo", "member_no"],
];

/** The limits' bounds (`INT_BOUNDS`, `apps/api/apps/library/settings/services.py`). */
export const MEMBER_LIMIT_BOUNDS = {
  max_books: { min: 1, max: 100 },
  max_loan_days: { min: 1, max: 366 },
} as const;
export type MemberLimit = keyof typeof MEMBER_LIMIT_BOUNDS;

/** Keyed so the compiler checks each set against the generated enum. */
const MEMBER_STATUS_SET: Record<LibraryMemberStatus, true> = {
  active: true,
  suspended: true,
  closed: true,
};
export const MEMBER_STATUSES = Object.keys(MEMBER_STATUS_SET) as LibraryMemberStatus[];

const MEMBER_TYPE_SET: Record<LibraryMemberType, true> = { student: true, staff: true };
export const MEMBER_TYPES = Object.keys(MEMBER_TYPE_SET) as LibraryMemberType[];

/** Column id -> `LibraryMemberViewSet.ordering_fields`. */
export const MEMBERS_SORT_FIELD: Readonly<Record<string, string>> = {
  member_no: "member_no",
  member_type: "member_type",
  status: "status",
  joined_on: "joined_on",
};
export const MEMBERS_SORTABLE_IDS = Object.keys(MEMBERS_SORT_FIELD);
export const MEMBERS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "member_no", desc: false },
];

export const MEMBERS_ACTIONS_COLUMN_ID = "actions";

/** The directory's URL filters (`useDataGridUrlState`). */
export const MEMBERS_URL_FILTERS = {
  type: {
    default: FILTER_ALL,
    isValid: (value: string) => value === FILTER_ALL || MEMBER_TYPES.some((type) => type === value),
  },
  status: {
    default: FILTER_ALL,
    isValid: (value: string) =>
      value === FILTER_ALL || MEMBER_STATUSES.some((status) => status === value),
  },
};

/** The form's fields a server error may name; any other is the form's message. */
export const MEMBER_CREATE_ERROR_FIELDS = [
  "member_type",
  "student_id",
  "user_id",
  "max_books",
  "max_loan_days",
] as const;
export const MEMBER_LIMIT_FIELDS = ["max_books", "max_loan_days"] as const;
