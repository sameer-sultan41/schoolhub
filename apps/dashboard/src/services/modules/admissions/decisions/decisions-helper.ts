import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { localInputToIso } from "@/lib/helpers";
import { DECISION_OUTCOMES } from "./decisions-constant";
import type { DraftDecisionValues } from "./decisions.schema";
import type {
  AdmissionDecisionOutcome,
  AdmissionDecisionQuery,
  DraftDecisionInput,
} from "./decisions-type";

/** The admission decisions' pure helpers. */

export function toDecisionQueryParams(query: AdmissionDecisionQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    decision: query.outcome,
    application: query.applicationId,
    campaign: query.campaignId,
  });
}

/** The offer lapses only on an acceptance; the form's outcome is checked by its schema. */
export function buildDraftDecisionInput(
  applicationId: string,
  values: DraftDecisionValues,
): DraftDecisionInput {
  const decision: AdmissionDecisionOutcome =
    DECISION_OUTCOMES.find((outcome) => outcome === values.decision) ?? "rejected";
  const input: DraftDecisionInput = {
    application_id: applicationId,
    decision,
    reason: values.reason,
  };
  const expires = decision === "accepted" ? localInputToIso(values.offer_expires_at) : null;
  if (expires) input.offer_expires_at = expires;
  return input;
}
