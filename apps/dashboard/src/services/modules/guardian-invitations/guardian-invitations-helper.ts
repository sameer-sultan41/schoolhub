import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import {
  GUARDIAN_INVITATIONS_QUERY_FIELDS,
  INVITATION_OUTCOMES,
} from "./guardian-invitations-constant";
import type {
  GuardianInvitationPageQuery,
  InvitationJobResult,
  InvitationOutcome,
} from "./guardian-invitations-type";

/** The list's query string: only the filters given are sent. */
export function toInvitationQueryParams(query: GuardianInvitationPageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    GUARDIAN_INVITATIONS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

const toCount = (value: unknown): number => (typeof value === "number" ? value : 0);

function toOutcome(code: string): InvitationOutcome {
  return (INVITATION_OUTCOMES as string[]).includes(code) ? (code as InvitationOutcome) : "failed";
}

/** A job's result, most frequent reason first. A job that stopped early has one too. */
export function toInvitationJobResult(result: Record<string, unknown>): InvitationJobResult {
  const counts = new Map<InvitationOutcome, number>();
  for (const [code, count] of Object.entries(result.reasons ?? {})) {
    const outcome = toOutcome(code);
    counts.set(outcome, (counts.get(outcome) ?? 0) + toCount(count));
  }
  return {
    invited: toCount(result.invited),
    notAttempted: toCount(result.not_attempted),
    reasons: [...counts]
      .map(([code, count]) => ({ code, count }))
      .sort((first, second) => second.count - first.count),
  };
}
