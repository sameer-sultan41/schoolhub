import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type TemplateOverrideRecord = ApiSchemas["NotificationTemplateOverride"];
export type PlatformTemplate = ApiSchemas["PlatformTemplate"];
export type TemplatePreview = ApiSchemas["NotificationTemplatePreview"];
export type TemplateChannel = ApiSchemas["NotificationChannelEnum"];

/** A new override: `code`, `channel` and `locale` are fixed once saved. */
export type TemplateOverrideInput = Pick<
  TemplateOverrideRecord,
  "code" | "channel" | "locale" | "name" | "subject" | "body" | "is_active"
>;

/** The fields an edit may change. */
export type TemplateOverrideUpdate = Partial<
  Pick<TemplateOverrideRecord, "name" | "subject" | "body" | "is_active">
>;

/** An SMS body's length in the encoding it will be sent in, and the parts it splits into. */
export interface SmsSegments {
  encoding: "gsm7" | "unicode";
  length: number;
  segments: number;
}
