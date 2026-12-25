import type { ApiSchemas } from "@schoolhub/api-client";

import type { ChainStep } from "@/lib/approval-chain";

/** The generated wire shapes (ADR-0017). */
export type LeavePolicyRecord = ApiSchemas["LeavePolicy"];
export type ApproverRoleRecord = ApiSchemas["ApproverRole"];
export type AccrualFrequency = ApiSchemas["BillingPeriodEnum"];
export type PolicyStaffType = ApiSchemas["StaffTypeEnum"];
export type PolicyApplicability = ApiSchemas["Applicability"];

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
