import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";

export type BillChargesMessages = Record<"required" | "monthInvalid", string>;

/** Bill now: whose charges, in which session, up to which month (`YYYY-MM`). */
export function createBillChargesSchema(messages: BillChargesMessages) {
  return z.object({
    student: z.string().min(1, messages.required),
    academic_session: z.string().min(1, messages.required),
    // A browser without a month picker shows a text box.
    through: z.string().refine((value) => isIsoDate(`${value}-01`), messages.monthInvalid),
  });
}
export type BillChargesFormValues = z.infer<ReturnType<typeof createBillChargesSchema>>;
