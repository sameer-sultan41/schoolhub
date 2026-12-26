import { z } from "zod";
import { ASSIGNABLE_SCOPES } from "./staff-roles-constant";

/**
 * The role form's schema, with `required` as the text a missing pick shows. Field names match the
 * API's. `isRoleOptional` is the invite's: someone can be invited before their role is decided.
 */
export function createRoleFormSchema(required: string, { isRoleOptional = false } = {}) {
  return z
    .object({
      role_id: z.string(),
      scope: z.enum(ASSIGNABLE_SCOPES),
      /** `""` = none picked; only the `campus` scope takes one. */
      campus_id: z.string(),
    })
    .superRefine((values, context) => {
      if (values.role_id === "") {
        if (!isRoleOptional) {
          context.addIssue({ code: "custom", path: ["role_id"], message: required });
        }
        return;
      }
      if (values.scope === "campus" && values.campus_id === "") {
        context.addIssue({ code: "custom", path: ["campus_id"], message: required });
      }
    });
}

export type RoleFormValues = z.infer<ReturnType<typeof createRoleFormSchema>>;
