import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). `form_schema` is D12's `FormSchema`
 * (`services/shared/admissions-form.ts`), typed `unknown` by the generator. */
export type AdmissionCampaignRecord = ApiSchemas["AdmissionCampaign"];
export type AdmissionCampaignStatus = ApiSchemas["AdmissionCampaignStatusEnum"];
export type CloneCampaignInput = ApiSchemas["CloneCampaign"];

/** Set by the server, never sent: status and publishing move only through the actions. */
type CampaignServerField =
  "id" | "seats_filled" | "status" | "is_published_on_website" | "created_at" | "updated_at";

export type AdmissionCampaignInput = Omit<AdmissionCampaignRecord, CampaignServerField>;
export type AdmissionCampaignUpdateInput = Omit<
  ApiSchemas["PatchedAdmissionCampaign"],
  CampaignServerField
>;

/** `GET /admission-campaigns` filters (`AdmissionCampaignFilterSet`). */
export interface AdmissionCampaignQuery extends AdmissionsListQuery {
  status?: AdmissionCampaignStatus;
  academicSessionId?: string;
  campusId?: string;
}
