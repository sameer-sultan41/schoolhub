import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { SUBMIT_DUPLICATES_META_KEY } from "./applications-constant";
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
