import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import type { AdmissionDecisionQuery } from "./decisions-type";

/** The admission decisions' pure helpers. */

export function toDecisionQueryParams(query: AdmissionDecisionQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    decision: query.outcome,
    application: query.applicationId,
    campaign: query.campaignId,
  });
}
