import { z } from "zod";

/**
 * A campaign's application form (admissions D12): the field types and the limits the API enforces
 * (`apps/api/apps/admissions/constants.py` and `form_schema.py`), declared once for the
 * dashboard's form builder and the website's apply form. The budget keeps a whole application
 * under the 8 KB body the WAF lets through.
 */

/** Every field type a form may use, in the builder's order. */
export const FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "date",
  "number",
  "select",
  "boolean",
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** The one field type that carries options. */
export const SELECT_FIELD_TYPE: FormFieldType = "select";

export const FORM_SCHEMA_MAX_FIELDS = 30;
/** The serialized `form_schema`, in UTF-8 bytes. */
export const FORM_SCHEMA_MAX_BYTES = 4096;
/** The serialized `form_data`, in UTF-8 bytes (Urdu is 2-3 bytes a character). */
export const FORM_DATA_MAX_BYTES = 5120;
export const FORM_FIELD_LABEL_MAX = 120;
export const FORM_FIELD_OPTIONS_MAX = 20;
export const FORM_FIELD_OPTION_MAX = 80;
export const FORM_FIELD_KEY_MAX = 40;
/** `form_schema.KEY_PATTERN`: lower-case snake_case, up to `FORM_FIELD_KEY_MAX` characters. */
export const FORM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
/** The longest answer to a `text` and a `textarea` field. */
export const TEXT_ANSWER_MAX = 150;
export const TEXTAREA_ANSWER_MAX = 500;
/** Documents of one type an application holds, not counting rejected ones. */
export const MAX_UPLOADS_PER_TYPE = 3;

/** One field of a campaign's form. The generated `form_schema` is `unknown`, so this narrows it. */
export const formSchemaFieldSchema = z.object({
  key: z.string().regex(FORM_FIELD_KEY_PATTERN),
  label: z.string().min(1).max(FORM_FIELD_LABEL_MAX),
  type: z.enum(FORM_FIELD_TYPES),
  required: z.boolean().optional(),
  options: z
    .array(z.string().min(1).max(FORM_FIELD_OPTION_MAX))
    .max(FORM_FIELD_OPTIONS_MAX)
    .optional(),
});

export const formSchemaSchema = z.object({
  fields: z.array(formSchemaFieldSchema).max(FORM_SCHEMA_MAX_FIELDS),
});

export type FormSchemaField = z.infer<typeof formSchemaFieldSchema>;
export type FormSchema = z.infer<typeof formSchemaSchema>;

const ONE_BYTE_MAX = 0x7f;
const TWO_BYTE_MAX = 0x7ff;
const THREE_BYTE_MAX = 0xffff;

/** `value` serialized compactly, in UTF-8 bytes: what the API measures a form against
 * (`json.dumps(..., ensure_ascii=False, separators=(",", ":"))`). */
export function utf8JsonSize(value: unknown): number {
  let bytes = 0;
  for (const char of JSON.stringify(value)) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint <= ONE_BYTE_MAX) bytes += 1;
    else if (codePoint <= TWO_BYTE_MAX) bytes += 2;
    else if (codePoint <= THREE_BYTE_MAX) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}
