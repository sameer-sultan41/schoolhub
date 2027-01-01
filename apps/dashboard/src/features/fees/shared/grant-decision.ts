import type { DiscountRecord, ScholarshipRecord } from "@/services";

export type GrantDecision = "approve" | "reject";

/** What the discounts and the scholarships tables both need to offer Approve and Reject. */
export interface GrantDecisionActions<T extends DiscountRecord | ScholarshipRecord> {
  /** Whether the viewer holds `fees.discount.approve`, the key for both kinds of grant. */
  canApprove: boolean;
  currentUserId: string | undefined;
  onDecide: (record: T, decision: GrantDecision) => void;
}

/** Whether the viewer added this grant: the one person the server never lets approve or reject it. */
export function isOwnGrant(
  grant: Pick<DiscountRecord, "requested_by">,
  currentUserId: string | undefined,
): boolean {
  return currentUserId !== undefined && grant.requested_by === currentUserId;
}
