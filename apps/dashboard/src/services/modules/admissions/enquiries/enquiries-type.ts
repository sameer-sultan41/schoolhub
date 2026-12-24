import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). */
export type EnquiryRecord = ApiSchemas["Enquiry"];
export type EnquirySource = ApiSchemas["EnquirySourceEnum"];
export type EnquiryStatus = ApiSchemas["EnquiryStatusEnum"];
export type ConvertEnquiryInput = ApiSchemas["ConvertEnquiry"];
export type MergeEnquiryInput = ApiSchemas["MergeEnquiry"];

/** Set by the server, never sent. */
type EnquiryServerField = "id" | "created_at" | "updated_at";

export type EnquiryInput = Omit<EnquiryRecord, EnquiryServerField>;
export type EnquiryUpdateInput = Omit<ApiSchemas["PatchedEnquiry"], EnquiryServerField>;

/** `GET /enquiries` filters. */
export interface EnquiryQuery extends AdmissionsListQuery {
  status?: EnquiryStatus;
  source?: EnquirySource;
  campaignId?: string;
  handledBy?: string;
}
