import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { SUBMIT_DUPLICATES_META_KEY } from "./applications-constant";
import type { FormSchema, FormSchemaField } from "@/services/shared/admissions-form";
import { humanizeSnakeCase } from "@/lib/helpers";
import type { ApplicationQuery } from "./applications-type";

/** The applications' pure helpers. */

export function toApplicationQueryParams(query: ApplicationQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    campaign: query.campaignId,
    class_id: query.classId,
    submitted_via: query.submittedVia,
  });
}

/** The duplicate ids a `:submit` response's `meta` carries; none when it carries no list. */
export function readDuplicateIds(meta: Record<string, unknown> | undefined): string[] {
  const value = meta?.[SUBMIT_DUPLICATES_META_KEY];
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

export type ApplicationAction =
  "edit" | "submit" | "review" | "draftDecision" | "withdraw" | "reissueToken";

export type MissingItem =
  | { kind: "field"; key: string }
  | { kind: "answer"; key: string; label: string }
  | { kind: "document"; documentType: string };

/** The server's `allowed_actions` names as the header's action names. */
const ACTION_BY_SERVER_NAME: Readonly<Record<string, ApplicationAction>> = {
  edit: "edit",
  submit: "submit",
  review: "review",
  draft_decision: "draftDecision",
  withdraw: "withdraw",
  reissue_token: "reissueToken",
};

const ANSWER_PREFIX = "form_data.";
const DOCUMENT_PREFIX = "documents.";

/** The detail's `allowed_actions` as action names, in the server's order; a name this client
 * does not know is dropped. */
export function parseAllowedActions(values: readonly string[]): ApplicationAction[] {
  return values.flatMap((value) => {
    const action = ACTION_BY_SERVER_NAME[value];
    return action === undefined ? [] : [action];
  });
}

/** The campaign form's fields, read from the stored `form_schema` (typed `unknown`). */
export function readFormSchemaFields(schema: unknown): FormSchemaField[] {
  const fields = (schema as Partial<FormSchema> | null | undefined)?.fields;
  return Array.isArray(fields) ? fields : [];
}

/**
 * The detail's `missing` entries (`<field>`, `form_data.<key>`, `documents.<type>`) as checklist
 * items. An answer is labelled from the campaign form's `schema`, else its humanised key.
 */
export function parseMissingItems(values: readonly string[], schema: unknown): MissingItem[] {
  const fields = readFormSchemaFields(schema);
  return values.map((value): MissingItem => {
    if (value.startsWith(ANSWER_PREFIX)) {
      const key = value.slice(ANSWER_PREFIX.length);
      const label = fields.find((field) => field.key === key)?.label ?? humanizeSnakeCase(key);
      return { kind: "answer", key, label };
    }
    if (value.startsWith(DOCUMENT_PREFIX)) {
      return { kind: "document", documentType: value.slice(DOCUMENT_PREFIX.length) };
    }
    return { kind: "field", key: value };
  });
}
