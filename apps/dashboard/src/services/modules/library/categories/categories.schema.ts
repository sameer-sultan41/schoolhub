import { z } from "zod";
import { CATEGORY_NAME_MAX } from "./categories-constant";

/** The category form's schema, with the API's own field names. */

export type CategoryFormMessages = Record<"required", string>;

export function createCategoryFormSchema(messages: CategoryFormMessages) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(CATEGORY_NAME_MAX),
    /** `""` for a top-level category. */
    parent_id: z.string(),
    description: z.string(),
  });
}

export type CategoryFormValues = z.infer<ReturnType<typeof createCategoryFormSchema>>;
