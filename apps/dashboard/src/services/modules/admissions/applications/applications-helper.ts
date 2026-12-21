import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { SUBMIT_DUPLICATES_META_KEY } from "./applications-constant";
import type { AdmissionCampaignRecord } from "@/services/modules/admissions/campaigns/campaigns-type";
import type { ApplicationDocumentRecord } from "@/services/modules/admissions/application-documents/application-documents-type";
import type { AdmissionDocumentType } from "@/services/modules/admissions/application-documents/application-documents-type";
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
  | { kind: "field"; key: string }
  | { kind: "answer"; key: string; label: string }
  | { kind: "document"; documentType: AdmissionDocumentType };

export function availableApplicationActions(_status: ApplicationStatus): ApplicationAction[] {
  return [];
}

export function missingApplicationItems(_input: {
  application: ApplicationRecord;
  campaign: AdmissionCampaignRecord;
  documents: readonly ApplicationDocumentRecord[];
}): MissingItem[] {
  return [{ kind: "field", key: "unimplemented" }];
}

export function isCampaignLate(_campaign: AdmissionCampaignRecord, _today: string): boolean {
  return false;
}

export function buildTrackingLink(_input: {
  protocol: string;
  slug: string;
  platformDomain: string;
  token: string;
}): string {
  return "";
}
