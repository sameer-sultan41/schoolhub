import { z } from "zod";

import {
  AUDIENCE_DEFAULTS,
  AUDIENCE_TYPES,
  audienceToFormValues,
  buildAudience,
  hasAudienceType,
  refineAudience,
  type AudienceMessages,
} from "@/features/communication/audience/audience-schema";
import { todayIsoDate } from "@/lib/helpers";
import type { NoticeInput, NoticeRecord } from "@/services";
import { NOTICE_TITLE_MAX, NOTICE_TYPES } from "@/services/modules/notices/notices-constant";

export interface NoticeFormMessages extends AudienceMessages {
  required: string;
  titleTooLong: string;
  validUntilPast: string;
}

/**
 * The notice form, snake_case like the API. A notice has no campus (`Notice` has no
 * `campus_id`); `valid_until` is an ISO date, `""` for none, and not in the past. Body is plain
 * text (D9).
 */
export function createNoticeFormSchema(messages: NoticeFormMessages) {
  return z
    .object({
      title: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(NOTICE_TITLE_MAX, messages.titleTooLong),
      body: z.string().trim().min(1, messages.required),
      notice_type: z.enum(NOTICE_TYPES),
      audience_type: z.union([z.enum(AUDIENCE_TYPES), z.literal("")]),
      class_ids: z.array(z.string()),
      section_class_id: z.string(),
      section_ids: z.array(z.string()),
      requires_acknowledgment: z.boolean(),
      valid_until: z.string(),
      show_on_website: z.boolean(),
    })
    .superRefine((values, ctx) => {
      refineAudience(values, ctx, messages);
      // ISO dates compare as strings.
      if (values.valid_until !== "" && values.valid_until < todayIsoDate()) {
        ctx.addIssue({ code: "custom", path: ["valid_until"], message: messages.validUntilPast });
      }
    });
}

export type NoticeFormValues = z.infer<ReturnType<typeof createNoticeFormSchema>>;

export function defaultNoticeFormValues(): NoticeFormValues {
  return {
    title: "",
    body: "",
    notice_type: "general",
    ...AUDIENCE_DEFAULTS,
    requires_acknowledgment: false,
    valid_until: "",
    show_on_website: false,
  };
}

export function recordToNoticeFormValues(record: NoticeRecord): NoticeFormValues {
  return {
    title: record.title,
    body: record.body,
    notice_type: record.notice_type ?? "general",
    ...audienceToFormValues(record),
    requires_acknowledgment: record.requires_acknowledgment ?? false,
    valid_until: record.valid_until ?? "",
    show_on_website: record.show_on_website ?? false,
  };
}

/** The request body. On create an empty optional is left out; on edit it is `null`, which clears
 * it (no end date, no stored filter after a switch to a whole-school audience). */
export function buildNoticeInput(values: NoticeFormValues, mode: "create" | "edit"): NoticeInput {
  if (!hasAudienceType(values)) throw new Error("The audience rules must pass first.");
  const clear = mode === "edit" ? null : undefined;
  const audience = buildAudience(values);
  return {
    title: values.title.trim(),
    body: values.body.trim(),
    notice_type: values.notice_type,
    audience_type: audience.audience_type,
    audience_filter: audience.audience_filter ?? clear,
    requires_acknowledgment: values.requires_acknowledgment,
    valid_until: values.valid_until || clear,
    show_on_website: values.show_on_website,
  };
}
