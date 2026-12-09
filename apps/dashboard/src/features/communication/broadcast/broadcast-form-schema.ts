import {
  createBroadcastSchema,
  type BroadcastFormValues,
} from "@/services/modules/broadcasts/broadcasts.schema";
import type { BroadcastRequest } from "@/services/modules/broadcasts/broadcasts-type";
import { buildAudience } from "@/features/communication/audience/audience-schema";

export { createBroadcastSchema };
export type { BroadcastFormValues };

export const BROADCAST_DEFAULTS: BroadcastFormValues = {
  audience_type: "all",
  campus_id: "",
  class_ids: [],
  section_class_id: "",
  section_ids: [],
  message: "",
};

/** Whether `key` names a broadcast form field: narrows a Zod issue's path segment. */
export function isBroadcastField(key: PropertyKey | undefined): key is keyof BroadcastFormValues {
  return typeof key === "string" && key in BROADCAST_DEFAULTS;
}

/** The request body: only the filter the audience type reads, and the campus when one is set. */
export function buildBroadcastRequest(values: BroadcastFormValues): BroadcastRequest {
  const request: BroadcastRequest = { ...buildAudience(values), message: values.message.trim() };
  if (values.campus_id !== "") request.campus_id = values.campus_id;
  return request;
}
