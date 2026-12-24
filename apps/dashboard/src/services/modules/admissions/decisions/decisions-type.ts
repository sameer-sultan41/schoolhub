import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). A decision moves only through its actions (D7). */
export type AdmissionDecisionRecord = ApiSchemas["AdmissionDecision"];
/** What the list and detail reads return: the record plus the actions the server still admits
 * this viewer (`allowed_actions`). An action's own response is the plain record. */
export type AdmissionDecisionRow = ApiSchemas["AdmissionDecisionWithActions"];
export type AdmissionDecisionOutcome = ApiSchemas["AdmissionDecisionOutcomeEnum"];
export type AdmissionDecisionStatus = ApiSchemas["AdmissionDecisionStatusEnum"];
export type DraftDecisionInput = ApiSchemas["DraftDecision"];
export type ApproveDecisionInput = ApiSchemas["ApproveDecision"];
export type ReturnDecisionInput = ApiSchemas["ReturnDecision"];
export type EnrollApplicantInput = ApiSchemas["EnrollApplicant"];
export type GuardianCandidate = ApiSchemas["GuardianCandidate"];

/** `GET /admission-decisions` filters. */
export interface AdmissionDecisionQuery extends AdmissionsListQuery {
  status?: AdmissionDecisionStatus;
  outcome?: AdmissionDecisionOutcome;
  applicationId?: string;
  campaignId?: string;
}
