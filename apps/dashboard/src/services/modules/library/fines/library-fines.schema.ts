import { z } from "zod";
import { isPositiveAmount } from "@/services/modules/library/settings/library-settings-helper";

/** The amount form behind both a new fine and an edited one. The amount stays the typed string. */
export function createFineAmountFormSchema(messages: { amountInvalid: string }) {
  return z.object({
    amount: z.string().trim().refine(isPositiveAmount, messages.amountInvalid),
  });
}

export type FineAmountFormValues = z.infer<ReturnType<typeof createFineAmountFormSchema>>;
