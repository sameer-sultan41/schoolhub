import type { AudienceFilter, CommunicationAudienceType } from "@/services";

import { AUDIENCE_TYPES, type AudienceType } from "./audience-types";

export { AUDIENCE_TYPES, type AudienceType };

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

/** The ids of `classIds` that are in `activeClassIds`; all of them while the classes are unknown. */
export function liveClassIds(
  classIds: readonly string[],
  activeClassIds: ReadonlySet<string> | undefined,
): string[] {
  return activeClassIds ? classIds.filter((id) => activeClassIds.has(id)) : [...classIds];
}

/**
 * The request's audience: the type, and only the filter key that type reads (a class audience
 * never carries stale `section_ids`, nor the reverse). With `activeClassIds`, a class no longer
 * active is left out, since the server answers a gone id with a 404. Call it on values that
 * passed the rules.
 */
export function buildAudience(
  values: AudienceFormValues & { audience_type: AudienceType },
  activeClassIds?: ReadonlySet<string>,
) {
  const built: BuiltAudience = { audience_type: values.audience_type };
  if (values.audience_type === "class") {
    built.audience_filter = { class_ids: liveClassIds(values.class_ids, activeClassIds) };
  }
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

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Whether the author changed the audience from the saved one (`audienceToFormValues`): an edit
 * sends the audience only then (L72), so a saved class that is no longer active cannot fail a
 * save that never touched it. */
export function audienceChanged(values: AudienceFormValues, saved: AudienceFormValues): boolean {
  return (
    values.audience_type !== saved.audience_type ||
    !sameIds(values.class_ids, saved.class_ids) ||
    !sameIds(values.section_ids, saved.section_ids)
  );
}
