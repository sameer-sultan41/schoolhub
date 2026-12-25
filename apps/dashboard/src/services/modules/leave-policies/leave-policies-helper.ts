import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import {
  CHAIN_FIRST_ONLY_KIND,
  CHAIN_MAX_STEPS,
  CHAIN_MIN_STEPS,
  CHAIN_ROLE_KIND,
  CHAIN_STEP_KINDS,
  LEAVE_POLICIES_QUERY_FIELDS,
} from "./leave-policies-constant";
import type {
  ChainProblem,
  ChainStep,
  ChainStepFormValue,
  ChainStepKind,
  LeavePolicyInput,
  LeavePolicyPageQuery,
  LeavePolicyRecord,
  PolicyApplicability,
} from "./leave-policies-type";
import type { LeavePolicyFormValues } from "./leave-policies.schema";

/** The leave-policies module's pure helpers: the list query, the chain rules and the form mapping. */

/** The list's query string: only the filters given are sent. */
export function toLeavePolicyQueryParams(query: LeavePolicyPageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    LEAVE_POLICIES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The kinds a step may take at `index`: `reports_to` only as the first step. */
export function chainKindsAt(index: number): ChainStepKind[] {
  return index === 0
    ? CHAIN_STEP_KINDS
    : CHAIN_STEP_KINDS.filter((kind) => kind !== CHAIN_FIRST_ONLY_KIND);
}

/** Why the chain cannot be saved, mirroring `core/approvals/chain.py::validate_chain`; `null`
 * when it can. */
export function chainProblem(steps: readonly ChainStepFormValue[]): ChainProblem | null {
  if (steps.length < CHAIN_MIN_STEPS) return "empty";
  if (steps.length > CHAIN_MAX_STEPS) return "tooMany";
  if (steps.some((step, index) => index > 0 && step.kind === CHAIN_FIRST_ONLY_KIND)) {
    return "reportsToNotFirst";
  }
  if (steps.some((step) => step.kind === CHAIN_ROLE_KIND && step.role_id === "")) {
    return "roleMissing";
  }
  return null;
}

/** Whether swapping steps `from` and `to` keeps `reports_to` first (or absent). */
export function canMoveChainStep(
  steps: readonly ChainStepFormValue[],
  from: number,
  to: number,
): boolean {
  if (to < 0 || to >= steps.length) return false;
  const moved = [...steps];
  const [step] = moved.splice(from, 1);
  if (!step) return false;
  moved.splice(to, 0, step);
  return chainProblem(moved) !== "reportsToNotFirst";
}

/** A stored chain as the editor's steps. */
export function chainToFormSteps(
  chain: readonly ChainStep[] | null | undefined,
): ChainStepFormValue[] {
  return (chain ?? []).map((step) => ({ kind: step.kind, role_id: step.role_id ?? "" }));
}

/** The editor's steps as the API's chain: a role id only on a role step. */
export function toChainBody(steps: readonly ChainStepFormValue[]): ChainStep[] {
  return steps.map((step) =>
    step.kind === CHAIN_ROLE_KIND
      ? { kind: step.kind, role_id: step.role_id }
      : { kind: step.kind },
  );
}

/** The form's starting values: the record's, or a new open-ended annual policy from `today`. */
export function leavePolicyToFormValues(
  record: LeavePolicyRecord | undefined,
  today: string,
): LeavePolicyFormValues {
  const applicability = record?.applicability ?? {};
  return {
    leave_type_id: record?.leave_type_id ?? "",
    name: record?.name ?? "",
    annual_quota_days: record?.annual_quota_days ?? "",
    accrual_frequency: record?.accrual_frequency ?? "annual",
    carry_forward_max_days: record?.carry_forward_max_days ?? "0",
    min_notice_days: String(record?.min_notice_days ?? 0),
    campus_ids: applicability.campus_ids ?? [],
    department_ids: applicability.department_ids ?? [],
    designation_ids: applicability.designation_ids ?? [],
    staff_types: applicability.staff_types ?? [],
    effective_from: record?.effective_from ?? today,
    effective_to: record?.effective_to ?? "",
    use_default_chain: !record?.approval_chain,
    approval_chain: chainToFormSteps(record?.approval_chain ?? record?.effective_approval_chain),
    is_active: record?.is_active ?? true,
  };
}

/** Applicability with only the dimensions chosen; `null` when none is (the policy covers all). */
function toApplicability(values: LeavePolicyFormValues): PolicyApplicability | null {
  const applicability: PolicyApplicability = {};
  if (values.campus_ids.length) applicability.campus_ids = values.campus_ids;
  if (values.department_ids.length) applicability.department_ids = values.department_ids;
  if (values.designation_ids.length) applicability.designation_ids = values.designation_ids;
  if (values.staff_types.length) applicability.staff_types = values.staff_types;
  return Object.keys(applicability).length ? applicability : null;
}

/** The body for create and edit alike. The school default chain is sent as `null`. */
export function buildLeavePolicyInput(values: LeavePolicyFormValues): LeavePolicyInput {
  return {
    leave_type_id: values.leave_type_id,
    name: values.name,
    annual_quota_days: values.annual_quota_days,
    accrual_frequency: values.accrual_frequency,
    carry_forward_max_days: values.carry_forward_max_days,
    min_notice_days: Number(values.min_notice_days),
    applicability: toApplicability(values),
    effective_from: values.effective_from,
    effective_to: values.effective_to || null,
    approval_chain: values.use_default_chain ? null : toChainBody(values.approval_chain),
    is_active: values.is_active,
  };
}
