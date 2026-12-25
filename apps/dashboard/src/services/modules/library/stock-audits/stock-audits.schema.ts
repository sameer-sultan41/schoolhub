import { z } from "zod";

/** The start form's schema, with the API's own field names. */
export const stockAuditFormSchema = z.object({
  /** `""` for the whole school. */
  campus_id: z.string(),
  /** `""` for every category. */
  book_category_id: z.string(),
});

export type StockAuditFormValues = z.infer<typeof stockAuditFormSchema>;
