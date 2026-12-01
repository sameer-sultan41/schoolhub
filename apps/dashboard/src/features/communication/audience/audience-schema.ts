import type { AudienceFilter, CommunicationAudienceType } from "@/services";
import { BROADCAST_AUDIENCE_TYPES } from "@/services/modules/broadcasts/broadcasts-constant";

/**
 * The audience every Communication form offers: the six types `audience.py` resolves without a
 * user picker (`custom` has none, D7), the broadcast's list. `class` and `section` reach the
 * guardians of those students.
 */
export const AUDIENCE_TYPES = BROADCAST_AUDIENCE_TYPES;
export type AudienceType = (typeof AUDIENCE_TYPES)[number];

/** The audience part of a form. `section_class_id` only narrows the section picker; the API
 * never sees it. `audience_type` is `""` for a saved audience the form cannot offer (`custom`),
 * so the author must choose again. */
export interface AudienceFormValues {
  audience_type: AudienceType | "";
  class_ids: string[];
  section_class_id: string;
  section_ids: string[];
}

/** A change from the pickers: they only ever pick an offered type. */
export type AudiencePatch = Partial<Omit<AudienceFormValues, "audience_type">> & {
  audience_type?: AudienceType;
};

export const AUDIENCE_DEFAULTS: AudienceFormValues = {
  audience_type: "all",
  class_ids: [],
  section_class_id: "",
  section_ids: [],
};

/** The messages a failed audience rule shows: already translated by the caller. */
export interface AudienceMessages {
  typeRequired: string;
  classRequired: string;
  sectionRequired: string;
}

/** What `refineAudience` needs of a `superRefine` context: somewhere to put an issue. */
export interface AudienceIssueSink {
  addIssue: (issue: { code: "custom"; path: string[]; message: string }) => void;
}

/** The audience rules, for a form schema's `superRefine`: a type is chosen, a class audience
 * names at least one class and a section audience at least one section. */
export function refineAudience(
  values: AudienceFormValues,
  ctx: AudienceIssueSink,
  messages: AudienceMessages,
): void {
  if (values.audience_type === "") {
    ctx.addIssue({ code: "custom", path: ["audience_type"], message: messages.typeRequired });
  }
  if (values.audience_type === "class" && values.class_ids.length === 0) {
    ctx.addIssue({ code: "custom", path: ["class_ids"], message: messages.classRequired });
  }
  if (values.audience_type === "section" && values.section_ids.length === 0) {
    ctx.addIssue({ code: "custom", path: ["section_ids"], message: messages.sectionRequired });
  }
}

export interface BuiltAudience {
  audience_type: AudienceType;
  audience_filter?: AudienceFilter;
}

/** The request's audience: the type, and only the filter key that type reads (a class audience
 * never carries stale `section_ids`, nor the reverse). Call it on values that passed the rules. */
export function buildAudience(values: AudienceFormValues & { audience_type: AudienceType }) {
  const built: BuiltAudience = { audience_type: values.audience_type };
  if (values.audience_type === "class") built.audience_filter = { class_ids: values.class_ids };
  if (values.audience_type === "section") {
    built.audience_filter = { section_ids: values.section_ids };
  }
  return built;
}

/** Whether the values name an offered type (the form's rules have passed). */
export function hasAudienceType<T extends AudienceFormValues>(
  values: T,
): values is T & { audience_type: AudienceType } {
  return values.audience_type !== "";
}

/** A saved record's audience as form values, for an edit. */
export function audienceToFormValues(record: {
  audience_type?: CommunicationAudienceType;
  audience_filter?: AudienceFilter | null;
}): AudienceFormValues {
  const saved = record.audience_type ?? "all";
  const offered = AUDIENCE_TYPES.find((type) => type === saved);
  return {
    audience_type: offered ?? "",
    class_ids: saved === "class" ? [...(record.audience_filter?.class_ids ?? [])] : [],
    section_class_id: "",
    section_ids: saved === "section" ? [...(record.audience_filter?.section_ids ?? [])] : [],
  };
}
