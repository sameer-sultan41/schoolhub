/**
 * A campaign's application form (D12): the field types and the limits the API enforces
 * (`apps/api/apps/admissions/constants.py` and `form_schema.py`), declared once here for the
 * campaign form's builder and the application form's answers. The budget keeps a whole
 * application under the 8 KB body the WAF lets through.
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
/** A field's key: lower-case snake_case (mirrors `KEY_PATTERN`,
 * `apps/api/apps/admissions/form_schema.py`, D12). */
export const ADMISSION_FORM_FIELD_KEY = new RegExp(`^[a-z][a-z0-9_]{0,${FORM_FIELD_KEY_MAX - 1}}$`);
/** The longest answer to a `text` and a `textarea` field. */
export const TEXT_ANSWER_MAX = 150;
export const TEXTAREA_ANSWER_MAX = 500;

/** A yes/no answer as the form's select holds it. */
export const FORM_ANSWER_TRUE = "true";
export const FORM_ANSWER_FALSE = "false";

/** One field of a campaign's form, as the API stores it. */
export interface FormSchemaField {
  key: string;
  label: string;
  type: FormFieldType;
  required?: boolean;
  options?: string[];
}

export interface FormSchema {
  fields: FormSchemaField[];
}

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
