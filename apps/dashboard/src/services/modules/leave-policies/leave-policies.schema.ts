import { z } from "zod";

import { Regex } from "@/lib/regex";
import {
  ACCRUAL_FREQUENCIES,
  CHAIN_STEP_KINDS,
  LEAVE_POLICY_NAME_MAX,
  POLICY_STAFF_TYPES,
} from "./leave-policies-constant";
import { chainProblem } from "./leave-policies-helper";
import type { AccrualFrequency, ChainStepKind, PolicyStaffType } from "./leave-policies-type";

/** The messages the policy form shows, by the form's own keys. */
export type LeavePolicyFormMessages = Record<
  "required" | "halfDays" | "wholeNumber" | "endBeforeStart" | "chain",
  string
>;

/** One chain step as the form holds it. */
export const chainStepFormSchema = z.object({
  kind: z.enum(CHAIN_STEP_KINDS as [ChainStepKind, ...ChainStepKind[]]),
  role_id: z.string(),
});

/** A chain the server would accept: 1-5 steps, `reports_to` only first, every role named. */
export const chainFormSchema = (message: string) =>
  z.array(chainStepFormSchema).refine((steps) => chainProblem(steps) === null, { message });

/** The policy form, with the API's field names; applicability's dimensions are flat lists. */
export function createLeavePolicyFormSchema(messages: LeavePolicyFormMessages) {
  return z
    .object({
      leave_type_id: z.string().min(1, messages.required),
      name: z.string().trim().min(1, messages.required).max(LEAVE_POLICY_NAME_MAX),
      annual_quota_days: z.string().trim().regex(Regex.HALF_DAYS, messages.halfDays),
      accrual_frequency: z.enum(ACCRUAL_FREQUENCIES as [AccrualFrequency, ...AccrualFrequency[]]),
      carry_forward_max_days: z.string().trim().regex(Regex.HALF_DAYS, messages.halfDays),
      min_notice_days: z.string().trim().regex(Regex.NON_NEGATIVE_INTEGER, messages.wholeNumber),
      campus_ids: z.array(z.string()),
      department_ids: z.array(z.string()),
      designation_ids: z.array(z.string()),
      staff_types: z.array(z.enum(POLICY_STAFF_TYPES as [PolicyStaffType, ...PolicyStaffType[]])),
      effective_from: z.string().regex(Regex.ISO_DATE, messages.required),
      effective_to: z.string(),
      use_default_chain: z.boolean(),
      approval_chain: z.array(chainStepFormSchema),
      is_active: z.boolean(),
    })
    .refine((values) => !values.effective_to || values.effective_to >= values.effective_from, {
      path: ["effective_to"],
      message: messages.endBeforeStart,
    })
    .refine((values) => values.use_default_chain || chainProblem(values.approval_chain) === null, {
      path: ["approval_chain"],
      message: messages.chain,
    });
}

export type LeavePolicyFormValues = z.infer<ReturnType<typeof createLeavePolicyFormSchema>>;
