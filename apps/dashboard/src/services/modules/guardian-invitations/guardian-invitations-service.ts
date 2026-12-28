import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toInvitationQueryParams } from "./guardian-invitations-helper";
import type {
  GuardianInvitationPageQuery,
  GuardianInvitationRow,
  InvitationMatchQuery,
  InvitationPlacementQuery,
  InvitationSelection,
  InvitationSummary,
  ReviewedGuardian,
} from "./guardian-invitations-type";

/** The bulk portal invitations' API calls, reached through `Services.guardianInvitations.*`. */

const paths = endpoints.guardianInvitations;

export async function fetchInvitationPage(
  query: GuardianInvitationPageQuery,
): Promise<Page<GuardianInvitationRow>> {
  return fetchPage<GuardianInvitationRow>(apiClient, paths.list, {
    query: toInvitationQueryParams(query),
  });
}

/** How many guardians are in each state and have each problem. */
export async function fetchInvitationSummary(
  query: InvitationPlacementQuery,
): Promise<InvitationSummary> {
  const { data } = await apiClient.get<InvitationSummary>(paths.summary, {
    query: toInvitationQueryParams(query),
  });
  return data;
}

/** Everyone the query matches who can be invited; a 422 when that is more than one job takes. */
export async function fetchInvitationSelection(
  query: InvitationMatchQuery,
): Promise<InvitationSelection> {
  const { data } = await apiClient.get<InvitationSelection>(paths.selection, {
    query: toInvitationQueryParams(query),
  });
  return data;
}

/** Invites the guardians as they were reviewed: `202` and a job. One key replays its first answer. */
export async function sendInvitations(
  guardians: readonly ReviewedGuardian[],
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(
    paths.bulkSend,
    { guardians: guardians.map(({ id, version }) => ({ id, version })) },
    { idempotencyKey },
  );
  return { jobId: data.job_id };
}
