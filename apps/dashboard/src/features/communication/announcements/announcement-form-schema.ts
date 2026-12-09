import { z } from "zod";

import {
  AUDIENCE_DEFAULTS,
  AUDIENCE_TYPES,
  audienceChanged,
  audienceToFormValues,
  buildAudience,
  hasAudienceType,
  refineAudience,
  type AudienceMessages,
} from "@/features/communication/audience/audience-schema";
import { isoToLocalInput, localInputToIso } from "@/lib/helpers";
import type { AnnouncementInput, AnnouncementRecord } from "@/services";
import { ANNOUNCEMENT_TITLE_MAX } from "@/services/modules/announcements/announcements-constant";

export interface AnnouncementFormMessages extends AudienceMessages {
  required: string;
  titleTooLong: string;
  expiresInPast: string;
}

/**
 * The announcement form, snake_case like the API so a server field error lands on its input.
 * `campus_id` is `""` for every campus; `expires_at` is a `datetime-local` value, `""` for none,
 * and must be in the future when set. Body is plain text (D9).
 */
export function createAnnouncementFormSchema(messages: AnnouncementFormMessages) {
  return z
    .object({
      title: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(ANNOUNCEMENT_TITLE_MAX, messages.titleTooLong),
      body: z.string().trim().min(1, messages.required),
      audience_type: z.union([z.enum(AUDIENCE_TYPES), z.literal("")]),
      class_ids: z.array(z.string()),
      section_class_id: z.string(),
      section_ids: z.array(z.string()),
      campus_id: z.string(),
      expires_at: z.string(),
      show_on_website: z.boolean(),
      is_emergency: z.boolean(),
    })
    .superRefine((values, ctx) => {
      refineAudience(values, ctx, messages);
      const expires = localInputToIso(values.expires_at);
      if (expires !== null && new Date(expires).getTime() <= Date.now()) {
        ctx.addIssue({ code: "custom", path: ["expires_at"], message: messages.expiresInPast });
      }
    });
}

export type AnnouncementFormValues = z.infer<ReturnType<typeof createAnnouncementFormSchema>>;

export function defaultAnnouncementFormValues(): AnnouncementFormValues {
  return {
    title: "",
    body: "",
    ...AUDIENCE_DEFAULTS,
    campus_id: "",
    expires_at: "",
    show_on_website: false,
    is_emergency: false,
  };
}

export function recordToAnnouncementFormValues(record: AnnouncementRecord): AnnouncementFormValues {
  return {
    title: record.title,
    body: record.body,
    ...audienceToFormValues(record),
    campus_id: record.campus_id ?? "",
    expires_at: isoToLocalInput(record.expires_at),
    show_on_website: record.show_on_website ?? false,
    is_emergency: record.is_emergency ?? false,
  };
}

export interface AnnouncementBuildOptions {
  /** `communication.announcement.publish`: only a publisher sees the emergency switch. */
  canSetEmergency: boolean;
  /** The record being edited; its audience is sent only when the author changed it. */
  record?: AnnouncementRecord;
  /** The active classes' ids, once loaded: a class no longer active is left out. */
  activeClassIds?: ReadonlySet<string>;
}

/**
 * The request body. On create an empty optional is left out; on edit it is `null`, which clears
 * it (a campus back to every campus, no expiry, no stored filter after a switch to a whole-school
 * audience). On edit the audience goes only when it changed (L72). `is_emergency` is sent only by
 * a holder of `.publish`, who alone sees the switch.
 */
export function buildAnnouncementInput(
  values: AnnouncementFormValues,
  { canSetEmergency, record, activeClassIds }: AnnouncementBuildOptions,
): AnnouncementInput {
  if (!hasAudienceType(values)) throw new Error("The audience rules must pass first.");
  const clear = record ? null : undefined;
  const input: AnnouncementInput = {
    title: values.title.trim(),
    body: values.body.trim(),
    campus_id: values.campus_id || clear,
    expires_at: localInputToIso(values.expires_at) ?? clear,
    show_on_website: values.show_on_website,
  };
  if (!record || audienceChanged(values, audienceToFormValues(record))) {
    const audience = buildAudience(values, activeClassIds);
    input.audience_type = audience.audience_type;
    input.audience_filter = audience.audience_filter ?? clear;
  }
  if (canSetEmergency) input.is_emergency = values.is_emergency;
  return input;
}
