import { z } from "zod";

import { Regex } from "@/lib/regex";
import { ADJUST_REASON_MAX } from "./leave-balances-constant";

/** The adjust dialog: a signed, non-zero change in whole or half days, and a reason. */
export function createAdjustBalanceSchema(messages: { delta: string; reason: string }) {
  return z.object({
    delta: z
      .string()
      .trim()
      .refine((value) => Regex.SIGNED_HALF_DAYS.test(value) && Number(value) !== 0, {
        message: messages.delta,
      }),
    reason: z.string().trim().min(1, messages.reason).max(ADJUST_REASON_MAX),
  });
}

export type AdjustBalanceFormValues = z.infer<ReturnType<typeof createAdjustBalanceSchema>>;

/** The year close dialog: the last day of the ended leave year. */
export function createYearCloseSchema(messages: { yearEnd: string }) {
  return z.object({ year_end: z.string().regex(Regex.ISO_DATE, messages.yearEnd) });
}

export type YearCloseFormValues = z.infer<ReturnType<typeof createYearCloseSchema>>;
