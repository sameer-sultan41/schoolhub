import {
  fetchInvitationPage,
  fetchInvitationSelection,
  fetchInvitationSummary,
  sendInvitations,
} from "./guardian-invitations-service";

export const GuardianInvitationsService = {
  fetchInvitationPage,
  fetchInvitationSummary,
  fetchInvitationSelection,
  sendInvitations,
};
export type {
  GuardianInvitationPageQuery,
  GuardianInvitationRow,
  InvitationProblem,
  InvitationState,
  InvitationSummary,
  ReviewedGuardian,
} from "./guardian-invitations-type";
