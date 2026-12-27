import { z } from "zod";
import { SAVED_REPORT_NAME_MAX, SAVED_REPORT_VISIBILITIES } from "./saved-reports-constant";

/** The save form's schema, with the API's own field names. */

export type SavedReportFormMessages = Record<"required" | "roleRequired", string>;

export function createSavedReportFormSchema(messages: SavedReportFormMessages) {
  return z
    .object({
      name: z.string().trim().min(1, messages.required).max(SAVED_REPORT_NAME_MAX),
      visibility: z.enum(SAVED_REPORT_VISIBILITIES),
      /** `""` for none. */
      shared_role_id: z.string(),
    })
    .refine((values) => values.visibility !== "role" || values.shared_role_id !== "", {
      path: ["shared_role_id"],
      message: messages.roleRequired,
    });
}

export type SavedReportFormValues = z.infer<ReturnType<typeof createSavedReportFormSchema>>;
