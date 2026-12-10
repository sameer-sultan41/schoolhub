import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import type { LeadQuery } from "./leads-type";

/** The leads' pure helpers. */

export function toLeadQueryParams(query: LeadQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    stage: query.stage,
    admission_campaign_id: query.campaignId,
    owner: query.owner,
    next_follow_up_at__lte: query.followUpBy,
  });
}
