import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toDecisionQueryParams } from "./decisions-helper";
import type {
  AdmissionDecisionQuery,
  AdmissionDecisionRecord,
  AdmissionDecisionRow,
  ApproveDecisionInput,
  DraftDecisionInput,
  EnrollApplicantInput,
  GuardianCandidate,
  ReturnDecisionInput,
} from "./decisions-type";

/** The admission decisions API calls (`/admission-decisions`), reached through
 * `Services.admissionDecisions.*`. */

const paths = endpoints.admissions.decisions;

export async function fetchDecisionPage(
  query: AdmissionDecisionQuery = {},
): Promise<Page<AdmissionDecisionRow>> {
  return fetchPage<AdmissionDecisionRow>(apiClient, paths.list, {
    query: toDecisionQueryParams(query),
  });
}

export async function fetchDecision(id: string): Promise<AdmissionDecisionRow> {
  const { data } = await apiClient.get<AdmissionDecisionRow>(paths.detail(id));
  return data;
}

/** A `pending_approval` decision; the application moves to `decision_pending`. */
export async function draftDecision(input: DraftDecisionInput): Promise<AdmissionDecisionRecord> {
  const { data } = await apiClient.post<AdmissionDecisionRecord>(paths.list, input);
  return data;
}

/** The approver must not be the drafter (409). `seat_override_reason` is needed past the
 * campaign's seat target. */
export async function approveDecision(
  id: string,
  input: ApproveDecisionInput,
): Promise<AdmissionDecisionRecord> {
  const { data } = await apiClient.post<AdmissionDecisionRecord>(paths.approve(id), input);
  return data;
}

export async function returnDecision(
  id: string,
  input: ReturnDecisionInput,
): Promise<AdmissionDecisionRecord> {
  const { data } = await apiClient.post<AdmissionDecisionRecord>(paths.return(id), input);
  return data;
}

/** The parent accepted the offer at the desk. */
export async function confirmOffer(id: string): Promise<AdmissionDecisionRecord> {
  const { data } = await apiClient.post<AdmissionDecisionRecord>(paths.confirmOffer(id));
  return data;
}

/** The student-management handoff (D11), one transaction. */
export async function enrollApplicant(
  id: string,
  input: EnrollApplicantInput,
): Promise<AdmissionDecisionRecord> {
  const { data } = await apiClient.post<AdmissionDecisionRecord>(paths.enroll(id), input);
  return data;
}

/** The guardians whose phone matches the applicant's guardian phone; staff pick one or none. */
export async function fetchGuardianCandidates(id: string): Promise<GuardianCandidate[]> {
  const { data } = await apiClient.get<GuardianCandidate[]>(paths.guardianCandidates(id));
  return data;
}
