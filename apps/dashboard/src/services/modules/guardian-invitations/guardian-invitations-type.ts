import type { ApiSchemas } from "@schoolhub/api-client";

export type GuardianInvitationRow = ApiSchemas["GuardianInvitation"];
export type InvitationState = ApiSchemas["InviteStateEnum"];
export type InvitationProblem = ApiSchemas["InviteProblemEnum"];
export type InvitationSummary = ApiSchemas["InvitationSummary"];
export type InvitationSelection = ApiSchemas["InvitationSelection"];

/** A guardian as reviewed: `version` changes with the email and the children it was checked with. */
export type ReviewedGuardian = InvitationSelection["items"][number];

/** Where one of the guardian's children is. */
export type InvitationPlacementQuery = {
  campusId?: string;
  classId?: string;
  sectionId?: string;
};

export type InvitationListFilters = InvitationPlacementQuery & {
  state?: string;
  problem?: string;
};

/** What the counts are of: the list's matches in every state. */
export type InvitationSummaryQuery = InvitationPlacementQuery & { search?: string };

/** What the list matches, without its page: a selection is of all of it. */
export type InvitationMatchQuery = InvitationListFilters & { search?: string };

export type GuardianInvitationPageQuery = InvitationMatchQuery & {
  page?: number;
  pageSize?: number;
  ordering?: string;
};

/** Why a guardian in a finished job was not invited (`portal_invitations/send.py`). */
export type InvitationOutcome =
  | InvitationProblem
  | "changed"
  | "already_invited"
  | "already_active"
  | "inactive"
  | "not_found"
  | "not_delivered"
  | "failed";

export interface InvitationJobResult {
  invited: number;
  /** Left when the job stopped early. */
  notAttempted: number;
  reasons: { code: InvitationOutcome; count: number }[];
}
