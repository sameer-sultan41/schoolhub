import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type LeavePolicyRecord = ApiSchemas["LeavePolicy"];
export type ApproverRoleRecord = ApiSchemas["ApproverRole"];
export type ChainStep = ApiSchemas["ChainStep"];
export type ChainStepKind = ApiSchemas["LeaveApprovalStepKindEnum"];
export type AccrualFrequency = ApiSchemas["BillingPeriodEnum"];
export type PolicyStaffType = ApiSchemas["StaffTypeEnum"];
export type PolicyApplicability = ApiSchemas["Applicability"];

/** One step as the chain editor holds it: a role step's role, or `""` for none yet. */
export interface ChainStepFormValue {
  kind: ChainStepKind;
  role_id: string;
}

/** Why a chain cannot be saved, by message key; `null` when it can. */
export type ChainProblem = "empty" | "tooMany" | "reportsToNotFirst" | "roleMissing";

/** One page of policies (`PageNumberPagination`). */
export interface LeavePolicyPageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  leaveTypeId?: string;
}

/** A create or edit body, with the API's own field names. */
export interface LeavePolicyInput {
  leave_type_id: string;
  name: string;
  annual_quota_days: string;
  accrual_frequency: AccrualFrequency;
  carry_forward_max_days: string;
  min_notice_days: number;
  applicability: PolicyApplicability | null;
  effective_from: string;
  effective_to: string | null;
  /** Null follows the school's default chain (`/hr-settings`). */
  approval_chain: ChainStep[] | null;
  is_active: boolean;
}
