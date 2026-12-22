import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). `lead_score`/`score_factors` stay null until AI
 * scoring ships (D4). */
export type LeadRecord = ApiSchemas["Lead"];
export type LeadStage = ApiSchemas["StageEnum"];
export type ConvertLeadInput = ApiSchemas["ConvertLead"];
export type ConvertedApplication = ApiSchemas["ConvertedApplication"];

/** Set by the server, never sent. */
type LeadServerField =
  | "id"
  | "enquiry_id"
  | "lead_score"
  | "score_factors"
  | "follow_up_reminded_at"
  | "is_follow_up_due"
  | "created_at"
  | "updated_at";

export type LeadInput = Omit<LeadRecord, LeadServerField>;
export type LeadUpdateInput = Omit<ApiSchemas["PatchedLead"], LeadServerField>;

/** `GET /leads` filters. */
export interface LeadQuery extends AdmissionsListQuery {
  stage?: LeadStage;
  campaignId?: string;
  owner?: string;
  /** `YYYY-MM-DD` or an ISO time: leads due for a follow-up by then. */
  followUpBy?: string;
}
