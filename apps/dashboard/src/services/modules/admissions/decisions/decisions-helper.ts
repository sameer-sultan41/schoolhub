import { ApiError, type QueryParams } from "@schoolhub/api-client";
import { GENDER_VALUES, RELATIONSHIP_VALUES } from "@schoolhub/types";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { localInputToIso } from "@/lib/helpers";
import { DECISION_OUTCOMES, NEW_GUARDIAN_CHOICE } from "./decisions-constant";
import type { DraftDecisionValues, EnrollValues } from "./decisions.schema";
import type {
  AdmissionDecisionOutcome,
  AdmissionDecisionQuery,
  DraftDecisionInput,
  EnrollApplicantInput,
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

export type DecisionAction = "approve" | "return" | "confirmOffer" | "enroll";

/** The server's `allowed_actions` names as this screen's action names. */
const ACTION_BY_SERVER_NAME: Readonly<Record<string, DecisionAction>> = {
  approve: "approve",
  return: "return",
  confirm_offer: "confirmOffer",
  enroll: "enroll",
};

/** A decision's `allowed_actions` as action names; a name this client does not know is dropped. */
export function parseDecisionActions(values: readonly string[]): DecisionAction[] {
  return values.flatMap((value) => {
    const action = ACTION_BY_SERVER_NAME[value];
    return action === undefined ? [] : [action];
  });
}

/** An applicant's single `applicant_name` as the student's two names: the last word is the
 * last name, the rest the first. A one-word name leaves the last name for staff to fill. */
export function splitApplicantName(name: string): { first_name: string; last_name: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { first_name: words[0] ?? "", last_name: "" };
  return { first_name: words.slice(0, -1).join(" "), last_name: words.at(-1) ?? "" };
}

export function buildEnrollInput(values: EnrollValues): EnrollApplicantInput {
  const isNew = values.guardian_choice === NEW_GUARDIAN_CHOICE;
  const input: EnrollApplicantInput = {
    first_name: values.first_name,
    last_name: values.last_name,
    gender: GENDER_VALUES.find((v) => v === values.gender) ?? "unspecified",
    section_id: values.section_id,
    admission_date: values.admission_date,
    relationship: RELATIONSHIP_VALUES.find((v) => v === values.relationship) ?? "other",
    roll_number: values.roll_number,
    duplicate_override_reason: values.duplicate_override_reason,
    capacity_override_reason: "",
    ...(values.campus_id ? { campus_id: values.campus_id } : {}),
    ...(isNew
      ? {
          new_guardian: {
            first_name: values.new_guardian_first_name,
            last_name: values.new_guardian_last_name,
            phone: values.new_guardian_phone,
            ...(values.new_guardian_email ? { email: values.new_guardian_email } : {}),
          },
        }
      : { guardian_id: values.guardian_choice }),
  };
  return input;
}

/** Resolves a write refused with `doneCode`: an earlier attempt already did it. */
export async function treatAsDone(request: Promise<unknown>, doneCode: string): Promise<void> {
  try {
    await request;
  } catch (error) {
    if (!(error instanceof ApiError && error.code === doneCode)) throw error;
  }
}
