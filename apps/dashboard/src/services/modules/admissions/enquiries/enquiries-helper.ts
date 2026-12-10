import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import type { EnquiryQuery } from "./enquiries-type";

/** The enquiries' pure helpers. */

export function toEnquiryQueryParams(query: EnquiryQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    source: query.source,
    admission_campaign_id: query.campaignId,
    handled_by: query.handledBy,
  });
}
