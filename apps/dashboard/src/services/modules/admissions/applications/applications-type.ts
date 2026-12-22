import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). `form_data` answers the campaign's `form_schema`
 * (D12). */
export type ApplicationRecord = ApiSchemas["Application"];
/** `GET /applications/{id}`: the row plus what the server says the page may offer. */
export type ApplicationDetailRecord = ApiSchemas["ApplicationDetail"];
export type ApplicationStatus = ApiSchemas["ApplicationStatusEnum"];
export type ApplicationChannel = ApiSchemas["SubmittedViaEnum"];
export type ReviewApplicationInput = ApiSchemas["ReviewApplication"];
export type WithdrawApplicationInput = ApiSchemas["WithdrawApplication"];
export type SubmitApplicationInput = ApiSchemas["SubmitApplication"];
export type IssuedToken = ApiSchemas["IssuedToken"];

/** Set by the server, never sent: status, number and review fields move only through the
 * actions. */
type ApplicationServerField =
  | "id"
  | "application_no"
  | "lead_id"
  | "submitted_via"
  | "status"
  | "submitted_at"
  | "reviewed_by"
  | "review_notes"
  | "created_at"
  | "updated_at";

export type ApplicationInput = Omit<ApplicationRecord, ApplicationServerField>;
/** The campaign cannot change once created. */
export type ApplicationUpdateInput = Omit<
  ApiSchemas["PatchedApplication"],
  ApplicationServerField | "admission_campaign_id"
>;

/** `:submit`'s result: the application, and the ids of other live applications to the same
 * campaign with the same name, date of birth and guardian phone (flagged, never blocked). */
export interface SubmittedApplication {
  application: ApplicationRecord;
  duplicateIds: string[];
}

/** `GET /applications` filters. */
export interface ApplicationQuery extends AdmissionsListQuery {
  status?: ApplicationStatus;
  campaignId?: string;
  classId?: string;
  submittedVia?: ApplicationChannel;
}
