import {
  FORM_DATA_MAX_BYTES,
  type FormSchemaField,
  formSchemaSchema,
  TEXT_ANSWER_MAX,
  TEXTAREA_ANSWER_MAX,
  utf8JsonSize,
} from "@schoolhub/types";
import { COPY } from "@/themes/default/copy";

/** A visitor's answers: text for every type but `boolean`, which is a checkbox. */
export type Answers = Record<string, string | boolean>;
export type FormDataValue = string | number | boolean;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ERRORS = COPY.admissions.errors;

/** The campaign's fields; a `form_schema` that does not parse (or is absent) is an empty form. */
export function parseFormFields(raw: unknown): FormSchemaField[] {
  const parsed = formSchemaSchema.safeParse(raw);
  return parsed.success ? parsed.data.fields : [];
}

function answerLimit(field: FormSchemaField): number | null {
  if (field.type === "text") return TEXT_ANSWER_MAX;
  if (field.type === "textarea") return TEXTAREA_ANSWER_MAX;
  return null;
}

function characterCount(value: string): number {
  return Array.from(value).length;
}

function fieldError(field: FormSchemaField, raw: string): string | null {
  const limit = answerLimit(field);
  if (limit !== null && characterCount(raw) > limit) return ERRORS.tooLong(limit);
  if (field.type === "number" && Number.isNaN(Number(raw))) return ERRORS.invalidNumber;
  if (field.type === "date" && !DATE_PATTERN.test(raw)) return ERRORS.invalidDate;
  if (field.type === "select" && !(field.options ?? []).includes(raw)) return ERRORS.invalidChoice;
  return null;
}

export interface CheckedAnswers {
  /** Field key → message. */
  errors: Record<string, string>;
  /** The answers to send: blanks left out, numbers as numbers. */
  formData: Record<string, FormDataValue>;
  /** The answers together exceed the byte budget the API (and the WAF) accepts. */
  tooLarge: boolean;
}

/** Checks the answers against the same limits the API enforces (admissions D12). */
export function checkAnswers(fields: FormSchemaField[], answers: Answers): CheckedAnswers {
  const errors: Record<string, string> = {};
  const formData: Record<string, FormDataValue> = {};

  for (const field of fields) {
    const answer = answers[field.key];
    if (field.type === "boolean") {
      if (answer === true) formData[field.key] = true;
      else if (field.required) errors[field.key] = ERRORS.required;
      continue;
    }
    const raw = typeof answer === "string" ? answer.trim() : "";
    if (raw === "") {
      if (field.required) errors[field.key] = ERRORS.required;
      continue;
    }
    const message = fieldError(field, raw);
    if (message) {
      errors[field.key] = message;
      continue;
    }
    formData[field.key] = field.type === "number" ? Number(raw) : raw;
  }

  return { errors, formData, tooLarge: utf8JsonSize(formData) > FORM_DATA_MAX_BYTES };
}
