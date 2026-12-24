import { z } from "zod";

/** The start form's schema; a blank category counts every category. */
export function createStartAuditFormSchema(messages: Record<"required", string>) {
  return z.object({
    campus_id: z.string().min(1, messages.required),
    asset_category_id: z.string(),
  });
}
export type StartAuditFormValues = z.infer<ReturnType<typeof createStartAuditFormSchema>>;
