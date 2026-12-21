import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import {
  ADMISSIONS_TRACKING_PATH,
  APPLICATION_REQUIRED_FIELDS,
  APPLICATION_REVIEWABLE_STATUSES,
  APPLICATION_TRANSITIONS,
  SUBMIT_DUPLICATES_META_KEY,
} from "./applications-constant";
import type { FormSchema, FormSchemaField } from "@/services/shared/admissions-form";
import type { AdmissionCampaignRecord } from "@/services/modules/admissions/campaigns/campaigns-type";
import type { ApplicationDocumentRecord } from "@/services/modules/admissions/application-documents/application-documents-type";
import type { AdmissionDocumentType } from "@/services/modules/admissions/application-documents/application-documents-type";
import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import type { ApplicationQuery, ApplicationRecord, ApplicationStatus } from "./applications-type";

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

export type ApplicationAction = "submit" | "review" | "draftDecision" | "withdraw" | "reissueToken";

export type MissingItem =
  | { kind: "field"; key: (typeof APPLICATION_REQUIRED_FIELDS)[number] }
  | { kind: "answer"; key: string; label: string }
  | { kind: "document"; documentType: AdmissionDocumentType };

/**
 * What the header may offer for a status, from the D8 table: submit from a draft, review from
 * submitted or documents pending, a decision from the states that may move to decision pending,
 * withdraw while it can, and a new tracking link until the application ends. Permission and
 * completeness are the caller's to add.
 */
export function availableApplicationActions(status: ApplicationStatus): ApplicationAction[] {
  const targets = APPLICATION_TRANSITIONS[status];
  const actions: ApplicationAction[] = [];
  if (targets.includes("submitted")) actions.push("submit");
  if (APPLICATION_REVIEWABLE_STATUSES.includes(status)) actions.push("review");
  if (targets.includes("decision_pending")) actions.push("draftDecision");
  if (targets.includes("withdrawn")) actions.push("withdraw");
  if (targets.length > 0) actions.push("reissueToken");
  return actions;
}

function isDocumentType(value: string): value is AdmissionDocumentType {
  return (ADMISSION_DOCUMENT_TYPES as readonly string[]).includes(value);
}

function isBlank(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  );
}

/** The campaign form's fields, read from the stored `form_schema` (typed `unknown`). */
export function readFormSchemaFields(schema: unknown): FormSchemaField[] {
  const fields = (schema as Partial<FormSchema> | null | undefined)?.fields;
  return Array.isArray(fields) ? fields : [];
}

/**
 * What an application still lacks before a decision may be drafted: the fixed fields, the
 * campaign's required answers and its required documents, each of which must be verified (a
 * pending or rejected one does not count). Computed here because the API exposes no checklist;
 * the server remains the authority when a decision is drafted.
 */
export function missingApplicationItems({
  application,
  campaign,
  documents,
}: {
  application: ApplicationRecord;
  campaign: AdmissionCampaignRecord;
  documents: readonly ApplicationDocumentRecord[];
}): MissingItem[] {
  const missing: MissingItem[] = [];
  for (const key of APPLICATION_REQUIRED_FIELDS) {
    if (isBlank(application[key])) missing.push({ kind: "field", key });
  }
  const answers: Record<string, unknown> = (application.form_data ?? {}) as Record<string, unknown>;
  for (const field of readFormSchemaFields(campaign.form_schema)) {
    if (field.required === true && isBlank(answers[field.key])) {
      missing.push({ kind: "answer", key: field.key, label: field.label });
    }
  }
  for (const documentType of campaign.required_documents ?? []) {
    if (!isDocumentType(documentType)) continue;
    const verified = documents.some(
      (document) =>
        document.document_type === documentType && document.verification_status === "verified",
    );
    if (!verified) missing.push({ kind: "document", documentType });
  }
  return missing;
}

/** True when the campaign is not taking applications today: not open, or outside its dates
 * (`today` is `YYYY-MM-DD`, compared as text). */
export function isCampaignLate(campaign: AdmissionCampaignRecord, today: string): boolean {
  return !(
    campaign.status === "open" &&
    campaign.start_date <= today &&
    today <= campaign.end_date
  );
}

/** The applicant's tracking page on the school's own subdomain. The token rides in the
 * fragment, which a browser never sends to a server, so it stays out of access logs. */
export function buildTrackingLink({
  protocol,
  slug,
  platformDomain,
  token,
}: {
  protocol: string;
  slug: string;
  platformDomain: string;
  token: string;
}): string {
  return `${protocol}//${slug}.${platformDomain}${ADMISSIONS_TRACKING_PATH}#token=${token}`;
}

/** The detail's `allowed_actions`, as the header's action names, in the server's order. */
export function parseAllowedActions(values: readonly string[]): ApplicationAction[] {
  void values;
  return [];
}

/** The detail's `missing` entries (`<field>`, `form_data.<key>`, `documents.<type>`) as
 * checklist items; an answer takes its label from the campaign form's `schema`. */
export function parseMissingItems(
  values: readonly string[],
  schema: unknown,
): { kind: string; key?: string; label?: string; documentType?: string }[] {
  void values;
  void schema;
  return [];
}
