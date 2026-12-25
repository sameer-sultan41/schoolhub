import { z } from "zod";

/** The start form's schema; a blank category counts every category. */
export function createStartAuditFormSchema(messages: Record<"required", string>) {
  return z.object({
    campus_id: z.string().min(1, messages.required),
    asset_category_id: z.string(),
  });
}
export type StartAuditFormValues = z.infer<ReturnType<typeof createStartAuditFormSchema>>;

/** The draft of unsaved counts in `sessionStorage` (`CountEdits`), which anything may have changed. */
export const countDraftSchema = z.record(
  z.string(),
  z.object({ value: z.string(), from: z.string().nullable() }),
);
