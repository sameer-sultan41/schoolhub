import { z } from "zod";

import { ApiError, type PlatformTemplate, type TemplateOverrideRecord } from "@/services";
import {
  TEMPLATE_NAME_MAX,
  TEMPLATE_SUBJECT_MAX,
} from "@/services/modules/notification-templates/notification-templates-constant";
import {
  isSubjectless,
  placeholdersIn,
} from "@/services/modules/notification-templates/notification-templates-helper";

export interface TemplateEditorMessages {
  required: string;
  nameTooLong: string;
  subjectTooLong: string;
  undeclared: (names: string) => string;
}

/** The fields the editor shows an error under (the rest fold into the form's message). */
export const TEMPLATE_EDITOR_FIELDS = ["name", "subject", "body", "is_active"] as const;

/**
 * The override editor. The subject is required unless the channel has none, and then it is
 * ignored (sent as `null`). Every `{{ placeholder }}` must be one the platform template
 * declares, the rule `assert_override_is_valid` applies on the server.
 */
export function createTemplateEditorSchema(
  platform: Pick<PlatformTemplate, "channel" | "variables">,
  messages: TemplateEditorMessages,
) {
  const subjectless = isSubjectless(platform.channel);
  const declared = new Set(platform.variables);
  return z
    .object({
      name: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(TEMPLATE_NAME_MAX, messages.nameTooLong),
      subject: z.string().trim().max(TEMPLATE_SUBJECT_MAX, messages.subjectTooLong),
      body: z.string().trim().min(1, messages.required),
      is_active: z.boolean(),
    })
    .superRefine((values, ctx) => {
      if (!subjectless && values.subject === "") {
        ctx.addIssue({ code: "custom", path: ["subject"], message: messages.required });
      }
      const used = placeholdersIn(`${subjectless ? "" : values.subject}\n${values.body}`);
      const unknown = used.filter((name) => !declared.has(name));
      if (unknown.length > 0) {
        ctx.addIssue({
          code: "custom",
          path: ["body"],
          message: messages.undeclared(unknown.join(", ")),
        });
      }
    });
}

export type TemplateEditorValues = z.infer<ReturnType<typeof createTemplateEditorSchema>>;

/** A new override starts from the platform text, named after the trigger it renders. */
export function editorDefaults(
  platform: PlatformTemplate,
  override: TemplateOverrideRecord | null,
): TemplateEditorValues {
  if (override) {
    return {
      name: override.name,
      subject: override.subject ?? "",
      body: override.body,
      is_active: override.is_active ?? true,
    };
  }
  return {
    name: (platform.description || platform.code).slice(0, TEMPLATE_NAME_MAX),
    subject: platform.subject ?? "",
    body: platform.body,
    is_active: true,
  };
}

/** The saved fields: no subject for a subjectless channel. */
export function editorToInput(platform: PlatformTemplate, values: TemplateEditorValues) {
  return {
    name: values.name.trim(),
    subject: isSubjectless(platform.channel) ? null : values.subject.trim(),
    body: values.body,
    is_active: values.is_active,
  };
}

/**
 * The server refuses undeclared placeholders as a domain rule (422) with the names in
 * `meta.undeclared_variables` and no field; this puts that refusal under `body`, in the same
 * words the client check uses. Any other error passes through.
 */
export function undeclaredVariablesOnBody(
  error: unknown,
  undeclared: (names: string) => string,
): unknown {
  if (!(error instanceof ApiError)) return error;
  const names = error.meta.undeclared_variables;
  if (!Array.isArray(names) || names.length === 0) return error;
  return new ApiError({
    code: error.code,
    message: error.message,
    status: error.status,
    url: error.url,
    details: [{ field: "body", issue: undeclared(names.map(String).join(", ")) }],
    requestId: error.requestId,
    meta: error.meta,
    retryAfter: error.retryAfter,
  });
}
