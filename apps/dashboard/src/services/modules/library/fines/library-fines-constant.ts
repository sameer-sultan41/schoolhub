import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import { MEMBER_URL_KEY } from "@/services/modules/library/issues/book-issues-constant";
import type { LibraryFinesQuery, LibraryFineStatus, LibraryFineType } from "./library-fines-type";

/** The library fines' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const LIBRARY_FINES_RESOURCE = "fines";

/** Each filter and its `/library-fines` query param; the paging params are the library's own. */
export const LIBRARY_FINES_QUERY_FIELDS: ReadonlyArray<readonly [keyof LibraryFinesQuery, string]> =
  [
    ["studentId", "student_id"],
    ["memberId", "member_id"],
    ["fineType", "fine_type"],
    ["status", "status"],
  ];

/** `WAIVE_REASON_MAX_LENGTH` in `apps/api/apps/library/fines/serializers.py`. */
export const LIBRARY_FINE_WAIVE_REASON_MAX = 500;

/** Keyed so the compiler checks each set against the generated enum. */
const FINE_STATUS_SET: Record<LibraryFineStatus, true> = {
  pending: true,
  posted: true,
  paid: true,
  waived: true,
};
export const LIBRARY_FINE_STATUSES = Object.keys(FINE_STATUS_SET) as LibraryFineStatus[];

const FINE_TYPE_SET: Record<LibraryFineType, true> = { overdue: true, lost: true, damage: true };
export const LIBRARY_FINE_TYPES = Object.keys(FINE_TYPE_SET) as LibraryFineType[];

/** Column id -> `LibraryFineViewSet.ordering_fields`. */
export const LIBRARY_FINES_SORT_FIELD: Readonly<Record<string, string>> = {
  amount: "amount",
  created_at: "created_at",
};
export const LIBRARY_FINES_SORTABLE_IDS = Object.keys(LIBRARY_FINES_SORT_FIELD);
export const LIBRARY_FINES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "created_at", desc: true },
];

export const LIBRARY_FINES_ACTIONS_COLUMN_ID = "actions";

/** The directory's URL filters (`useDataGridUrlState`). */
export const LIBRARY_FINES_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) =>
      value === FILTER_ALL || LIBRARY_FINE_STATUSES.some((status) => status === value),
  },
  type: {
    default: FILTER_ALL,
    isValid: (value: string) =>
      value === FILTER_ALL || LIBRARY_FINE_TYPES.some((type) => type === value),
  },
  [MEMBER_URL_KEY]: { default: "", isValid: isUuid },
};

/** The dialogs' fields a server error may name; any other is the form's message. */
export const LIBRARY_FINE_AMOUNT_FIELDS = ["amount"] as const;
export const LIBRARY_FINE_WAIVE_FIELDS = ["reason"] as const;
