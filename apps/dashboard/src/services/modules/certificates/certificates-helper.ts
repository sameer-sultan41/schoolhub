import type { QueryParams } from "@schoolhub/api-client";

import { chainToFormSteps, toChainBody } from "@/lib/approval-chain";
import { rekeyFieldErrors } from "@/lib/error-message";
import { copyMappedFields } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import {
  CERTIFICATE_MANUAL_PREFIX,
  CERTIFICATE_NO_APPROVAL_CATEGORY,
  CERTIFICATE_ONE_PER_SESSION_CATEGORY,
  CERTIFICATE_TEMPLATE_ERROR_FIELDS,
  CERTIFICATE_TEMPLATE_LIMITS,
  CERTIFICATE_TEMPLATES_QUERY_FIELDS,
} from "./certificates-constant";
import type {
  CertificateDraft,
  CertificateMergeField,
  CertificateSettings,
  CertificateSettingsUpdate,
  CertificateSubjectType,
  CertificateTemplate,
  CertificateTemplateContent,
  CertificateTemplateInput,
  CertificateTemplatePageQuery,
  CertificateTemplateStarter,
} from "./certificates-type";
import {
  templateNeedsApproval,
  type CertificateMergeFieldValue,
  type CertificateSettingsFormValues,
  type CertificateTemplateFormValues,
} from "./certificates.schema";

/** The certificates module's pure helpers: the list query, the form mapping, the merge fields. */

/** The list's query string: only the filters given are sent. */
export function toTemplateQueryParams(query: CertificateTemplatePageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    CERTIFICATE_TEMPLATES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

export function isManualField(key: string): boolean {
  return key.startsWith(CERTIFICATE_MANUAL_PREFIX);
}

/** The parts of a declared field the form edits; the API works out where its value comes from. */
function toMergeFieldValues(fields: CertificateDraft["merge_fields"] | undefined) {
  return (fields ?? []).map(({ key, label, required, requester_may_fill }) => ({
    key,
    label,
    required,
    requester_may_fill,
  }));
}

type LayoutSource = Pick<
  CertificateTemplate,
  "merge_fields" | "header_config" | "signatory_config"
>;

/** The parts a saved template and a starter share, as the form holds them. */
function layoutToFormValues(source: LayoutSource | undefined) {
  const header = source?.header_config;
  return {
    merge_fields: toMergeFieldValues(source?.merge_fields),
    header_config: {
      show_logo: header?.show_logo ?? true,
      show_school_name: header?.show_school_name ?? true,
      title: header?.title ?? "",
      subtitle: header?.subtitle ?? "",
      align: header?.align ?? ("center" as const),
    },
    // A starter leaves out the keys its signatory doesn't use, whatever the generated type says.
    signatory_config: (source?.signatory_config ?? []).map(
      (signatory: Partial<NonNullable<LayoutSource["signatory_config"]>[number]>) => ({
        title: signatory.title ?? "",
        name_source: signatory.name_source ?? ("approver" as const),
        name: signatory.name ?? "",
        signature_file_id: signatory.signature_file_id ?? "",
      }),
    ),
  };
}

/** The form's starting values: the saved template's, or an empty student certificate. */
export function templateToFormValues(
  template: CertificateTemplate | undefined,
): CertificateTemplateFormValues {
  return {
    name: template?.name ?? "",
    code: template?.code ?? "",
    locale: template?.locale ?? "",
    category: template?.category ?? "custom",
    subject_type: template?.subject_type ?? "student",
    body_html: template?.body_html ?? "",
    ...layoutToFormValues(template),
    paper_size: template?.paper_size ?? "A4",
    orientation: template?.orientation ?? "portrait",
    requires_approval: template?.requires_approval ?? true,
    use_default_chain: !template?.approval_chain,
    approval_chain: chainToFormSteps(template?.approval_chain),
    one_per_session: template?.one_per_session ?? false,
    requestable_in_portal: template?.requestable_in_portal ?? false,
    serial_format: template?.serial_format ?? "",
  };
}

/** The form after a starter is picked: its content, over the rules the user has already set. A rule
 * that the last category fixed on was not set by the user, so it goes with that category. */
export function applyStarter(
  values: CertificateTemplateFormValues,
  starter: CertificateTemplateStarter,
): CertificateTemplateFormValues {
  return {
    ...values,
    name: starter.name,
    code: starter.code,
    category: starter.category,
    subject_type: starter.subject_type,
    body_html: starter.body_html,
    ...layoutToFormValues(starter),
    one_per_session:
      starter.category === CERTIFICATE_ONE_PER_SESSION_CATEGORY ||
      (values.category !== CERTIFICATE_ONE_PER_SESSION_CATEGORY && values.one_per_session),
  };
}

/** The fields declared once an AI draft replaces the wording: the draft's own, after the manual
 * ones already written, which the draft may leave out. */
export function mergeFieldsWithDraft(
  current: readonly CertificateMergeFieldValue[],
  draft: CertificateDraft,
): CertificateMergeFieldValue[] {
  const drafted = toMergeFieldValues(draft.merge_fields);
  const draftedKeys = new Set(drafted.map((field) => field.key));
  const kept = current.filter((field) => isManualField(field.key) && !draftedKeys.has(field.key));
  return [...kept, ...drafted];
}

/** The record fields a template about `subject` may use. */
export function fieldsForSubject(
  catalogue: readonly CertificateMergeField[],
  subject: CertificateSubjectType,
): CertificateMergeField[] {
  return catalogue.filter((field) => field.subject_type === null || field.subject_type === subject);
}

/** The declared fields a template about `subject` may keep: manual ones, and the record fields that
 * subject has. With no catalogue to check against, nothing is dropped. */
export function mergeFieldsForSubject(
  declared: readonly CertificateMergeFieldValue[],
  catalogue: readonly CertificateMergeField[],
  subject: CertificateSubjectType,
): CertificateMergeFieldValue[] {
  if (catalogue.length === 0) return [...declared];
  const available = new Set(fieldsForSubject(catalogue, subject).map((field) => field.key));
  return declared.filter((field) => isManualField(field.key) || available.has(field.key));
}

export function placeholderFor(key: string): string {
  return `{{${key}}}`;
}

/** A record field as a template declares it. */
export function toRecordField(field: CertificateMergeField): CertificateMergeFieldValue {
  return { key: field.key, label: field.label, required: true, requester_may_fill: false };
}

/** The declared fields, plus every record field the body uses without declaring it (one typed by
 * hand). Anything else undeclared is left for the API to refuse by name. */
export function withUsedRecordFields(
  body: string,
  declared: readonly CertificateMergeFieldValue[],
  available: readonly CertificateMergeField[],
): CertificateMergeFieldValue[] {
  const used = new Set([...body.matchAll(Regex.MERGE_PLACEHOLDER)].map((match) => match[1]));
  const known = new Set(declared.map((field) => field.key));
  const added = available.filter((field) => used.has(field.key) && !known.has(field.key));
  return [...declared, ...added.map(toRecordField)];
}

/** A key for a new manual field, from its label; a label with no Latin letters gets `field`. */
export function manualFieldKey(label: string, taken: readonly string[]): string {
  const slug = label
    .normalize("NFKD")
    .replace(Regex.COMBINING_MARKS, "")
    .toLowerCase()
    .replace(Regex.NON_SLUG_CHARACTERS, "-")
    .replace(Regex.EDGE_HYPHENS, "")
    .replaceAll("-", "_");
  const stem = Regex.STARTS_WITH_LETTER.test(slug)
    ? slug
    : ["field", slug].filter(Boolean).join("_");
  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? "" : `_${String(attempt)}`;
    const room = CERTIFICATE_TEMPLATE_LIMITS.manualKey - suffix.length;
    const key = `${CERTIFICATE_MANUAL_PREFIX}${stem.slice(0, room)}${suffix}`;
    if (!taken.includes(key)) return key;
  }
}

/** What a draft's save sends. A rule that doesn't apply to the category or subject is sent as the
 * API requires it, whatever its hidden switch last held. */
export function buildTemplateContent(
  values: CertificateTemplateFormValues,
  catalogue: readonly CertificateMergeField[],
): CertificateTemplateContent {
  const isStudent = values.subject_type === "student";
  const needsApproval = templateNeedsApproval(values);
  return {
    name: values.name,
    body_html: values.body_html,
    merge_fields: withUsedRecordFields(
      values.body_html,
      values.merge_fields,
      fieldsForSubject(catalogue, values.subject_type),
    ).map((field) => ({
      ...field,
      requester_may_fill: isStudent && isManualField(field.key) && field.requester_may_fill,
    })),
    paper_size: values.paper_size,
    orientation: values.orientation,
    header_config: values.header_config,
    signatory_config: values.signatory_config.map((signatory) => {
      const isFixed = signatory.name_source === "fixed";
      return {
        title: signatory.title,
        name_source: signatory.name_source,
        name: isFixed ? signatory.name : "",
        signature_file_id:
          isFixed && signatory.signature_file_id ? signatory.signature_file_id : null,
      };
    }),
    requires_approval: needsApproval,
    approval_chain:
      !needsApproval || values.use_default_chain ? null : toChainBody(values.approval_chain),
    one_per_session:
      values.category === CERTIFICATE_ONE_PER_SESSION_CATEGORY ||
      (isStudent && values.one_per_session),
    requestable_in_portal: isStudent && values.requestable_in_portal,
    serial_format: values.serial_format,
  };
}

/** What creating a template sends: its content and the fields that are fixed from then on. */
export function buildTemplateInput(
  values: CertificateTemplateFormValues,
  catalogue: readonly CertificateMergeField[],
): CertificateTemplateInput {
  return {
    code: values.code,
    locale: values.locale,
    category: values.category,
    subject_type: values.subject_type,
    ...buildTemplateContent(values, catalogue),
  };
}

/** A refusal on `merge_fields[0].label` belongs to the form's `merge_fields` section. */
export function foldNestedFieldErrors(error: unknown): unknown {
  return rekeyFieldErrors(error, (field) => {
    const base = field.split(Regex.FIELD_PATH_SEPARATOR)[0];
    return base === "" || base === field ? undefined : base;
  });
}

/** The fields with an input on the form just now, so a refusal on a hidden one shows at the top. */
export function visibleTemplateFields(values: CertificateTemplateFormValues): readonly string[] {
  const hidden = new Set<string>();
  if (values.category !== CERTIFICATE_NO_APPROVAL_CATEGORY) hidden.add("requires_approval");
  if (!templateNeedsApproval(values) || values.use_default_chain) hidden.add("approval_chain");
  if (values.subject_type !== "student") {
    hidden.add("one_per_session").add("requestable_in_portal");
  }
  return CERTIFICATE_TEMPLATE_ERROR_FIELDS.filter((field) => !hidden.has(field));
}

export function settingsToFormValues(settings: CertificateSettings): CertificateSettingsFormValues {
  return {
    default_approval_chain: chainToFormSteps(settings.default_approval_chain),
    tc_requires_clear_dues: settings.tc_requires_clear_dues,
  };
}

/** Only what the user changed from the values the form was filled with, so a save leaves alone every
 * setting they didn't touch. */
export function buildSettingsUpdate(
  values: CertificateSettingsFormValues,
  filledWith: CertificateSettingsFormValues,
): CertificateSettingsUpdate {
  const chain = toChainBody(values.default_approval_chain);
  const filledChain = toChainBody(filledWith.default_approval_chain);
  return {
    ...(JSON.stringify(chain) !== JSON.stringify(filledChain) && { default_approval_chain: chain }),
    ...(values.tc_requires_clear_dues !== filledWith.tc_requires_clear_dues && {
      tc_requires_clear_dues: values.tc_requires_clear_dues,
    }),
  };
}
