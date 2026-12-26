import { FILTER_ALL } from "@/lib/constants";
import type { StudentChargesQuery, StudentChargeStatus } from "./student-charges-type";

/** The student charges module's constants. */

/** The query-key module every charge read lives under; a write invalidates it. */
export const STUDENT_CHARGES_QUERY_MODULE = "student-charges";
export const STUDENT_CHARGES_LIST_RESOURCE = "list";

/** Every status, keyed so the compiler checks the set against the generated enum (L32). */
const STUDENT_CHARGE_STATUSES_SET: Record<StudentChargeStatus, true> = {
  pending: true,
  invoiced: true,
  covered: true,
  waived: true,
  canceled: true,
};
export const STUDENT_CHARGE_STATUSES = Object.keys(
  STUDENT_CHARGE_STATUSES_SET,
) as StudentChargeStatus[];
/** The only status that can be waived or billed. */
export const STUDENT_CHARGE_PENDING: StudentChargeStatus = "pending";

/** camelCase `StudentChargesQuery` key -> the list's query param. */
export const STUDENT_CHARGES_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof StudentChargesQuery, string]
> = [
  ["status", "status"],
  ["search", "search"],
  ["ordering", "ordering"],
  ["cursor", "cursor"],
  ["pageSize", "page_size"],
];

/** Rows per page: the cursor list has no page-size picker. */
export const STUDENT_CHARGES_PAGE_SIZE = 25;

/** Column id -> the `?ordering=` field `/student-charges` accepts. */
export const STUDENT_CHARGES_SORT_FIELD: Record<string, string> = {
  month: "period_start",
  amount: "amount",
};
export const STUDENT_CHARGES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "month", desc: true },
];

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...STUDENT_CHARGE_STATUSES];

/** The list opens on what is still to be billed. */
export const STUDENT_CHARGES_URL_FILTERS = {
  status: {
    default: STUDENT_CHARGE_PENDING as string,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
};

export const CHARGE_WAIVE_REASON_MAX = 2000;
/** A refusal on `status` (no longer pending) has no input, so it shows as the form's message. */
export const CHARGE_WAIVE_ERROR_FIELDS = ["reason"] as const;
export const BILL_CHARGES_ERROR_FIELDS = ["academic_session", "through"] as const;
