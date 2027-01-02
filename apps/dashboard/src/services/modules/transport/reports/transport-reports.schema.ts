import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";

/** The transport-reports module's one form, Bill now for a month (`YYYY-MM`). The reports' own
 * filters are URL state checked by `TRANSPORT_REPORT_URL_FILTERS` and `transportReportProblem`. */
export function createBillRidersSchema(messages: Record<"monthInvalid", string>) {
  return z.object({
    // A browser without a month picker shows a text box.
    month: z.string().refine((value) => isIsoDate(`${value}-01`), messages.monthInvalid),
  });
}
export type BillRidersFormValues = z.infer<ReturnType<typeof createBillRidersSchema>>;
