import { z } from "zod";

import { Regex } from "@/lib/regex";
import {
  DESIGNATION_CODE_MAX,
  DESIGNATION_DESCRIPTION_MAX,
  DESIGNATION_LEVEL_MAX,
  DESIGNATION_NAME_MAX,
} from "./designations-constant";

/** The messages the designation form shows, by the form's own keys. */
export type DesignationFormMessages = Record<"required" | "levelInvalid", string>;

/** The designation form, with the API's field names. A blank level means "none". */
export function createDesignationFormSchema(messages: DesignationFormMessages) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(DESIGNATION_NAME_MAX),
    code: z.string().trim().max(DESIGNATION_CODE_MAX),
    description: z.string().trim().max(DESIGNATION_DESCRIPTION_MAX),
    level: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === "" ||
          (Regex.POSITIVE_INTEGER.test(value) && Number(value) <= DESIGNATION_LEVEL_MAX),
        { message: messages.levelInvalid },
      ),
    is_active: z.boolean(),
  });
}

export type DesignationFormValues = z.infer<ReturnType<typeof createDesignationFormSchema>>;
