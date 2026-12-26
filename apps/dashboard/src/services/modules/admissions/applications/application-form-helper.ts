import type { AdmissionCampaignRecord } from "@/services/modules/admissions/campaigns/campaigns-type";
import { FORM_ANSWER_TRUE, type FormSchemaField } from "@/services/shared/admissions-form";
import type { ApplicationFormValues } from "./application-form.schema";
import type {
  ApplicationInput,
  ApplicationRecord,
  ApplicationUpdateInput,
} from "./applications-type";

/** The application form's pure helpers: a new application, and an edit before a decision. */

type Answers = ApplicationFormValues["form_data"];

function answerToText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/** The form's empty answers: every question needs a value for its input to stay controlled. */
export function blankAnswers(fields: readonly FormSchemaField[]): Answers {
  return Object.fromEntries(fields.map((field) => [field.key, ""]));
}

export function blankApplicationValues(): ApplicationFormValues {
  return {
    admission_campaign_id: "",
    campus_id: "",
    class_id: "",
    applicant_name: "",
    applicant_dob: "",
    applicant_gender: "",
    guardian_name: "",
    guardian_phone: "",
    guardian_email: "",
    form_data: {},
  };
}

export function applicationToFormValues(
  record: ApplicationRecord,
  fields: readonly FormSchemaField[],
): ApplicationFormValues {
  const stored = (record.form_data ?? {}) as Record<string, unknown>;
  return {
    admission_campaign_id: record.admission_campaign_id,
    campus_id: record.campus_id ?? "",
    class_id: record.class_id,
    applicant_name: record.applicant_name,
    applicant_dob: record.applicant_dob,
    applicant_gender: record.applicant_gender ?? "",
    guardian_name: record.guardian_name,
    guardian_phone: record.guardian_phone,
    guardian_email: record.guardian_email ?? "",
    form_data: Object.fromEntries(
      fields.map((field) => [field.key, answerToText(stored[field.key])]),
    ),
  };
}

function answerFromText(field: FormSchemaField, text: string): string | number | boolean {
  if (field.type === "number") return Number(text);
  if (field.type === "boolean") return text === FORM_ANSWER_TRUE;
  return text;
}

/** `form_data` as the API takes it: each answer in its question's type, blanks left out. */
export function buildAnswers(
  fields: readonly FormSchemaField[],
  answers: Answers,
): Record<string, string | number | boolean> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const text = (answers[field.key] ?? "").trim();
      return text === "" ? [] : [[field.key, answerFromText(field, text)] as const];
    }),
  );
}

export function haveAnswersChanged(
  fields: readonly FormSchemaField[],
  answers: Answers,
  initial: Answers,
): boolean {
  return fields.some(({ key }) => (answers[key] ?? "").trim() !== (initial[key] ?? "").trim());
}

/** The answers changed from `initial`, over the `latest` ones for the rest. */
export function mergeAnswers(
  fields: readonly FormSchemaField[],
  answers: Answers,
  initial: Answers,
  latest: Answers,
): Answers {
  return Object.fromEntries(
    fields.map((field) => {
      const source = haveAnswersChanged([field], answers, initial) ? answers : latest;
      return [field.key, source[field.key] ?? ""];
    }),
  );
}

export function buildApplicationInput(
  values: ApplicationFormValues,
  fields: readonly FormSchemaField[],
): ApplicationInput {
  return {
    admission_campaign_id: values.admission_campaign_id,
    class_id: values.class_id,
    ...(values.campus_id === "" ? {} : { campus_id: values.campus_id }),
    applicant_name: values.applicant_name,
    applicant_dob: values.applicant_dob,
    applicant_gender: values.applicant_gender,
    guardian_name: values.guardian_name,
    guardian_phone: values.guardian_phone,
    guardian_email: values.guardian_email,
    form_data: buildAnswers(fields, values.form_data),
  };
}

const EDITABLE_KEYS = [
  "class_id",
  "applicant_name",
  "applicant_dob",
  "applicant_gender",
  "guardian_name",
  "guardian_phone",
  "guardian_email",
] as const satisfies readonly (keyof ApplicationFormValues)[];

/**
 * An edit's PATCH body: only what differs from `initial`. The API checks a sent campus against
 * the caller's reach and a sent class against the campaign, so an untouched one is left out.
 * `form_data` goes whole when any answer changed, because the API replaces it: `latest` is the
 * record as last read, so an answer a colleague changed meanwhile is kept.
 */
export function buildApplicationUpdateInput(
  values: ApplicationFormValues,
  initial: ApplicationFormValues,
  latest: ApplicationFormValues,
  fields: readonly FormSchemaField[],
): ApplicationUpdateInput {
  const body: ApplicationUpdateInput = {};
  for (const key of EDITABLE_KEYS) {
    if (values[key] !== initial[key]) body[key] = values[key];
  }
  if (values.campus_id !== initial.campus_id) body.campus_id = values.campus_id || null;
  if (haveAnswersChanged(fields, values.form_data, initial.form_data)) {
    body.form_data = buildAnswers(
      fields,
      mergeAnswers(fields, values.form_data, initial.form_data, latest.form_data),
    );
  }
  return body;
}

/** The fields with an input a server error can show under. */
export function applicationErrorFields(
  fields: readonly FormSchemaField[],
  shown: { campaign: boolean; campus: boolean },
): string[] {
  return [
    ...(shown.campaign ? ["admission_campaign_id"] : []),
    ...(shown.campus ? ["campus_id"] : []),
    ...EDITABLE_KEYS,
    ...fields.map((field) => `form_data.${field.key}`),
  ];
}

/** The campaigns whose dates include `today`; all of them while `today` is unknown, as the API
 * checks it too. */
export function campaignsTakingApplications(
  campaigns: readonly AdmissionCampaignRecord[],
  today: string | undefined,
): AdmissionCampaignRecord[] {
  return campaigns.filter(
    (campaign) =>
      today === undefined || (campaign.start_date <= today && today <= campaign.end_date),
  );
}

/** The classes a campaign admits: every one when it targets none. */
export function admittedClasses<TClass extends { id: string }>(
  campaign: AdmissionCampaignRecord | undefined,
  classes: readonly TClass[],
): TClass[] {
  const targets = campaign?.target_class_ids ?? [];
  return classes.filter((item) => targets.length === 0 || targets.includes(item.id));
}
