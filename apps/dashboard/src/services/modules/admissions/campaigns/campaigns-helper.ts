import type { QueryParams } from "@schoolhub/api-client";

import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import type { AdmissionDocumentType } from "@/services/modules/admissions/application-documents/application-documents-type";
import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import {
  FORM_FIELD_TYPES,
  SELECT_FIELD_TYPE,
  type FormFieldType,
  type FormSchema,
  type FormSchemaField,
} from "@/services/shared/admissions-form";
import {
  CAMPAIGN_ERROR_FIELDS,
  CAMPAIGN_FORM_FIELD_ERROR_KEYS,
  CAMPAIGN_LIVE_STATUSES,
} from "./campaigns-constant";
import type { CampaignFormFieldValues, CampaignFormValues } from "./campaigns.schema";
import type {
  AdmissionCampaignInput,
  AdmissionCampaignQuery,
  AdmissionCampaignRecord,
  AdmissionCampaignUpdateInput,
} from "./campaigns-type";

/** The admission campaigns' pure helpers: plain data in, plain data out. */

export function toCampaignQueryParams(query: AdmissionCampaignQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    academic_session_id: query.academicSessionId,
    campus_id: query.campusId,
  });
}

/** A campaign can be edited, published or closed only while it is a draft or open. */
export function isCampaignLive(record: Pick<AdmissionCampaignRecord, "status">): boolean {
  return CAMPAIGN_LIVE_STATUSES.includes(record.status);
}

/** Publishing puts a live campaign on the website; one already there has nothing to do. */
export function canPublishCampaign(
  record: Pick<AdmissionCampaignRecord, "status" | "is_published_on_website">,
): boolean {
  return isCampaignLive(record) && !record.is_published_on_website;
}

/** The select options as typed, one per line, blank lines dropped. */
export function splitOptions(text: string): string[] {
  return text
    .split("\n")
    .map((option) => option.trim())
    .filter((option) => option !== "");
}

/** The builder's rows as the API stores them; only a select carries `options`. */
export function toFormSchema(rows: readonly CampaignFormFieldValues[]): FormSchema {
  return {
    fields: rows.map((row) => {
      const field: FormSchemaField = {
        key: row.key.trim(),
        label: row.label.trim(),
        type: row.type,
        required: row.required,
      };
      if (row.type === SELECT_FIELD_TYPE) field.options = splitOptions(row.options);
      return field;
    }),
  };
}

function isFieldType(value: unknown): value is FormFieldType {
  return FORM_FIELD_TYPES.includes(value as FormFieldType);
}

/** A stored `form_schema` (typed `unknown` by the generator) as builder rows. The API only
 * stores what D12 allows, so a row it would refuse is not expected; an unknown type still
 * reads as text rather than breaking the form. */
export function formSchemaToRows(schema: unknown): CampaignFormFieldValues[] {
  const fields = (schema as Partial<FormSchema> | null | undefined)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.map((field: Partial<FormSchemaField>) => ({
    key: field.key ?? "",
    label: field.label ?? "",
    type: isFieldType(field.type) ? field.type : "text",
    required: field.required === true,
    options: (field.options ?? []).join("\n"),
  }));
}

export function emptyFormField(): CampaignFormFieldValues {
  return { key: "", label: "", type: "text", required: false, options: "" };
}

export function defaultCampaignFormValues(): CampaignFormValues {
  return {
    name: "",
    academic_session_id: "",
    campus_id: "",
    target_class_ids: [],
    start_date: "",
    end_date: "",
    seats_target: "",
    application_fee: "",
    description: "",
    required_documents: [],
    form_schema: { fields: [] },
  };
}

function isDocumentType(value: string): value is AdmissionDocumentType {
  return ADMISSION_DOCUMENT_TYPES.includes(value as AdmissionDocumentType);
}

export function recordToCampaignFormValues(record: AdmissionCampaignRecord): CampaignFormValues {
  return {
    name: record.name,
    academic_session_id: record.academic_session_id,
    campus_id: record.campus_id ?? "",
    target_class_ids: record.target_class_ids ?? [],
    start_date: record.start_date,
    end_date: record.end_date,
    seats_target: record.seats_target == null ? "" : String(record.seats_target),
    application_fee: record.application_fee ?? "",
    description: record.description ?? "",
    required_documents: (record.required_documents ?? []).filter(isDocumentType),
    form_schema: { fields: formSchemaToRows(record.form_schema) },
  };
}

/** Form values -> the write body. A blank campus is every campus, and a blank seat target or
 * fee clears it, so create and edit send the same body. */
export function buildCampaignInput(values: CampaignFormValues): AdmissionCampaignInput {
  const seats = values.seats_target.trim();
  const fee = values.application_fee.trim();
  return {
    name: values.name.trim(),
    academic_session_id: values.academic_session_id,
    campus_id: values.campus_id || null,
    target_class_ids: values.target_class_ids,
    start_date: values.start_date,
    end_date: values.end_date,
    seats_target: seats === "" ? null : Number(seats),
    application_fee: fee === "" ? null : fee,
    description: values.description.trim(),
    required_documents: values.required_documents,
    form_schema: toFormSchema(values.form_schema.fields),
  };
}

/** True when a `formState.dirtyFields` entry marks any change: a flag, or a nested object or
 * array holding one. */
export function hasDirty(entry: unknown): boolean {
  if (entry === true) return true;
  if (Array.isArray(entry)) return entry.some(hasDirty);
  if (entry !== null && typeof entry === "object") return Object.values(entry).some(hasDirty);
  return false;
}

/** An edit's PATCH body: only the fields the user changed (`formState.dirtyFields`), so a
 * value the API would now refuse (a class deactivated since it was saved) is not re-sent with
 * an unrelated change. `form_schema` and the lists go whole when any part changed. */
export function buildCampaignUpdateInput(
  values: CampaignFormValues,
  dirtyFields: Readonly<Record<string, unknown>>,
): AdmissionCampaignUpdateInput {
  const full = buildCampaignInput(values);
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(full)) {
    if (hasDirty(dirtyFields[key])) body[key] = value;
  }
  return body;
}

/** The paths a server error may name on the form: the top-level fields, and each builder row's
 * inputs (`form_schema.fields.<n>.key`) for the rows on screen. */
export function campaignErrorFields(fieldCount: number): string[] {
  const rows = Array.from({ length: fieldCount }, (_, index) =>
    CAMPAIGN_FORM_FIELD_ERROR_KEYS.map((input) => `form_schema.fields.${index}.${input}`),
  );
  return [...CAMPAIGN_ERROR_FIELDS, ...rows.flat()];
}

/** Whether the campaign has no campus of its own, which leaves the application's to pick. */
export function isSchoolWide(campaigns: readonly AdmissionCampaignRecord[], id: string): boolean {
  const campaign = campaigns.find((item) => item.id === id);
  return campaign !== undefined && !campaign.campus_id;
}
