import { z } from "zod";

import { Regex } from "@/lib/regex";
import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import {
  FORM_FIELD_LABEL_MAX,
  FORM_FIELD_OPTION_MAX,
  FORM_FIELD_OPTIONS_MAX,
  FORM_FIELD_TYPES,
  FORM_SCHEMA_MAX_BYTES,
  FORM_SCHEMA_MAX_FIELDS,
  SELECT_FIELD_TYPE,
  utf8JsonSize,
  ADMISSION_FORM_FIELD_KEY,
} from "@/services/shared/admissions-form";
import { CAMPAIGN_NAME_MAX } from "./campaigns-constant";
import { splitOptions, toFormSchema } from "./campaigns-helper";

/**
 * The campaign form's schema, with the API's own field names, so a server error keyed
 * `form_schema.fields.3.key` lands under that input. Every D12 limit comes from
 * `services/shared/admissions-form.ts`; the API enforces the same ones.
 */

export type CampaignFormMessages = Record<
  | "required"
  | "endBeforeStart"
  | "seatsInvalid"
  | "amountInvalid"
  | "keyInvalid"
  | "keyDuplicate"
  | "labelTooLong"
  | "optionsRequired"
  | "tooManyOptions"
  | "optionTooLong"
  | "duplicateOption"
  | "tooManyFields"
  | "formTooLarge",
  string
>;

export const CAMPAIGN_FORM_MESSAGE_KEYS: CampaignFormMessages = {
  required: "required",
  endBeforeStart: "endBeforeStart",
  seatsInvalid: "seatsInvalid",
  amountInvalid: "amountInvalid",
  keyInvalid: "keyInvalid",
  keyDuplicate: "keyDuplicate",
  labelTooLong: "labelTooLong",
  optionsRequired: "optionsRequired",
  tooManyOptions: "tooManyOptions",
  optionTooLong: "optionTooLong",
  duplicateOption: "duplicateOption",
  tooManyFields: "tooManyFields",
  formTooLarge: "formTooLarge",
};

/** One row of the form builder. `options` is typed one per line and sent as a list. */
function createFormFieldSchema(messages: CampaignFormMessages) {
  return z
    .object({
      key: z.string().trim().regex(ADMISSION_FORM_FIELD_KEY, messages.keyInvalid),
      label: z
        .string()
        .trim()
        .min(1, messages.required)
        .max(FORM_FIELD_LABEL_MAX, messages.labelTooLong),
      type: z.enum(FORM_FIELD_TYPES),
      required: z.boolean(),
      options: z.string(),
    })
    .superRefine((field, ctx) => {
      if (field.type !== SELECT_FIELD_TYPE) return;
      const options = splitOptions(field.options);
      const problem =
        options.length === 0
          ? messages.optionsRequired
          : options.length > FORM_FIELD_OPTIONS_MAX
            ? messages.tooManyOptions
            : options.some((option) => option.length > FORM_FIELD_OPTION_MAX)
              ? messages.optionTooLong
              : new Set(options).size !== options.length
                ? messages.duplicateOption
                : undefined;
      if (problem) ctx.addIssue({ code: "custom", path: ["options"], message: problem });
    });
}

/** Blank, or a whole number of at least one seat (`validate_seats_target`). */
function optionalPositiveInteger(message: string) {
  return z
    .string()
    .trim()
    .refine((value) => value === "" || Regex.POSITIVE_INTEGER.test(value), message);
}

export function createCampaignFormSchema(messages: CampaignFormMessages) {
  const fields = z
    .array(createFormFieldSchema(messages))
    .max(FORM_SCHEMA_MAX_FIELDS, messages.tooManyFields)
    .superRefine((rows, ctx) => {
      const seen = new Set<string>();
      rows.forEach((row, index) => {
        const key = row.key.trim();
        if (seen.has(key)) {
          ctx.addIssue({ code: "custom", path: [index, "key"], message: messages.keyDuplicate });
        }
        seen.add(key);
      });
      if (utf8JsonSize(toFormSchema(rows)) > FORM_SCHEMA_MAX_BYTES) {
        ctx.addIssue({ code: "custom", message: messages.formTooLarge });
      }
    });

  return z
    .object({
      name: z.string().trim().min(1, messages.required).max(CAMPAIGN_NAME_MAX),
      academic_session_id: z.string().regex(Regex.UUID, messages.required),
      /** `""` is every campus. */
      campus_id: z.string(),
      target_class_ids: z.array(z.string()),
      start_date: z.string().regex(Regex.ISO_DATE, messages.required),
      end_date: z.string().regex(Regex.ISO_DATE, messages.required),
      seats_target: optionalPositiveInteger(messages.seatsInvalid),
      application_fee: z
        .string()
        .trim()
        .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid),
      description: z.string(),
      required_documents: z.array(z.enum(ADMISSION_DOCUMENT_TYPES)),
      form_schema: z.object({ fields }),
    })
    .refine((values) => values.end_date >= values.start_date, {
      path: ["end_date"],
      message: messages.endBeforeStart,
    });
}

export const campaignFormSchema = createCampaignFormSchema(CAMPAIGN_FORM_MESSAGE_KEYS);

export type CampaignFormValues = z.infer<typeof campaignFormSchema>;
export type CampaignFormFieldValues = CampaignFormValues["form_schema"]["fields"][number];

/** `POST /admission-campaigns/{id}:clone`: a target session, and an optional new name. */
export function createCloneCampaignFormSchema(required: string) {
  return z.object({
    academic_session_id: z.string().regex(Regex.UUID, required),
    name: z.string().trim().max(CAMPAIGN_NAME_MAX),
  });
}

export const cloneCampaignFormSchema = createCloneCampaignFormSchema("required");

export type CloneCampaignFormValues = z.infer<typeof cloneCampaignFormSchema>;
