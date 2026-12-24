import { isUuid } from "@/lib/helpers";
import type {
  AccrualFrequency,
  ChainStepKind,
  LeavePolicyPageQuery,
  PolicyStaffType,
} from "./leave-policies-type";

/** The leave-policies module's constants. */

export const LEAVE_POLICIES_QUERY_MODULE = "leave-policies";
export const LEAVE_POLICIES_LIST_RESOURCE = "list";
export const APPROVER_ROLES_RESOURCE = "approver-roles";
export const LEAVE_POLICIES_ACTIONS_COLUMN_ID = "actions";

/** Column id -> `?ordering=` field (`LeavePolicyViewSet.ordering_fields`). */
export const LEAVE_POLICIES_SORT_FIELD: Record<string, string> = {
  name: "name",
  effectiveFrom: "effective_from",
};
export const LEAVE_POLICIES_SORTABLE_IDS = Object.keys(LEAVE_POLICIES_SORT_FIELD);
export const LEAVE_POLICIES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "effectiveFrom", desc: true },
];
export const LEAVE_POLICIES_URL_FILTERS = {
  leaveType: { default: "", isValid: isUuid },
};

/** A camelCase query key and the list's query param for it. */
export const LEAVE_POLICIES_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof LeavePolicyPageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["leaveTypeId", "leave_type_id"],
];

/** Every accrual frequency and staff type, keyed so the compiler checks them against the enums. */
const ACCRUAL_SET: Record<AccrualFrequency, true> = { annual: true, monthly: true };
export const ACCRUAL_FREQUENCIES = Object.keys(ACCRUAL_SET) as AccrualFrequency[];
const STAFF_TYPE_SET: Record<PolicyStaffType, true> = { teaching: true, non_teaching: true };
export const POLICY_STAFF_TYPES = Object.keys(STAFF_TYPE_SET) as PolicyStaffType[];

/** The chain's step kinds; `reports_to` may only be the first (hr-leave §7, decision 2). */
const STEP_KIND_SET: Record<ChainStepKind, true> = { reports_to: true, role: true, any: true };
export const CHAIN_STEP_KINDS = Object.keys(STEP_KIND_SET) as ChainStepKind[];
export const CHAIN_FIRST_ONLY_KIND: ChainStepKind = "reports_to";
export const CHAIN_ROLE_KIND: ChainStepKind = "role";
/** `MIN_CHAIN_STEPS` / `MAX_CHAIN_STEPS` (`hr_leave/settings/services.py`). */
export const CHAIN_MIN_STEPS = 1;
export const CHAIN_MAX_STEPS = 5;

/** `LeavePolicy.name` length. */
export const LEAVE_POLICY_NAME_MAX = 100;

/** The fields a server error may name. Applicability's dimensions report under `applicability`. */
export const LEAVE_POLICY_ERROR_FIELDS = [
  "leave_type_id",
  "name",
  "annual_quota_days",
  "accrual_frequency",
  "carry_forward_max_days",
  "min_notice_days",
  "effective_from",
  "effective_to",
  "is_active",
] as const;
