import {
  approveDecision,
  confirmOffer,
  draftDecision,
  enrollApplicant,
  fetchDecision,
  fetchDecisionPage,
  fetchGuardianCandidates,
  returnDecision,
} from "./decisions-service";

export const AdmissionDecisionsService = {
  fetchDecisionPage,
  fetchDecision,
  draftDecision,
  approveDecision,
  returnDecision,
  confirmOffer,
  enrollApplicant,
  fetchGuardianCandidates,
};
export type {
  AdmissionDecisionOutcome,
  AdmissionDecisionQuery,
  AdmissionDecisionRecord,
  AdmissionDecisionRow,
  AdmissionDecisionStatus,
  ApproveDecisionInput,
  DraftDecisionInput,
  EnrollApplicantInput,
  GuardianCandidate,
  ReturnDecisionInput,
} from "./decisions-type";
