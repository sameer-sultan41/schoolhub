import { z } from "zod";

import { Regex } from "@/lib/regex";
import { chainStepFormSchema } from "@/services/modules/leave-policies/leave-policies.schema";
import { chainProblem } from "@/services/modules/leave-policies/leave-policies-helper";
import { LEAVE_YEAR_BASES } from "./hr-settings-constant";
import type { LeaveYearBasis } from "./hr-settings-type";

/** The HR settings form. An empty default chain means "any approver" (the server's fallback). */
export function createHrSettingsSchema(messages: {
  wholeNumber: string;
  ratio: string;
  chain: string;
}) {
  return z
    .object({
      basis: z.enum(LEAVE_YEAR_BASES as [LeaveYearBasis, ...LeaveYearBasis[]]),
      start_month: z.string(),
      escalation_days: z.string().trim().regex(Regex.POSITIVE_INTEGER, messages.wholeNumber),
      coverage_min_ratio: z
        .string()
        .trim()
        .refine((value) => Number(value) > 0 && Number(value) <= 1, { message: messages.ratio }),
      use_any_approver: z.boolean(),
      default_leave_approval_chain: z.array(chainStepFormSchema),
    })
    .refine(
      (values) =>
        values.use_any_approver || chainProblem(values.default_leave_approval_chain) === null,
      { path: ["default_leave_approval_chain"], message: messages.chain },
    );
}

export type HrSettingsFormValues = z.infer<ReturnType<typeof createHrSettingsSchema>>;
