"use client";

import type { PermissionKey } from "@schoolhub/types";

import {
  BOOK_KEYS,
  FINE_KEYS,
  LOAN_VIEW_KEY,
  MEMBER_KEYS,
} from "@/features/library/library-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** What the viewer may do with loans, members and fines. An action needs its own key and the keys
 * of what it reads: the desk looks up the member and the copy, and a return looks up the open
 * loan, which without `library.member.view` would find only the viewer's own. */
export function useCirculationPermissions() {
  const { data: currentUser } = useCurrentUser();
  const holds = (...keys: PermissionKey[]) => keys.every((key) => hasPermission(currentUser, key));

  const canReadLoans = holds(LOAN_VIEW_KEY, MEMBER_KEYS.view);
  const canReadFines = holds(FINE_KEYS.view);
  return {
    isLoaded: currentUser !== undefined,
    userId: currentUser?.id,
    canReadLoans,
    canReadFines,
    canIssueAtDesk: holds(BOOK_KEYS.issue, BOOK_KEYS.view, MEMBER_KEYS.view),
    canReturnAtDesk: canReadLoans && holds(BOOK_KEYS.return, BOOK_KEYS.view),
    canRenew: canReadLoans && holds(BOOK_KEYS.renew),
    canMarkLost: canReadLoans && holds(BOOK_KEYS.return),
    canUpdateMembers: holds(MEMBER_KEYS.view, MEMBER_KEYS.update),
    canAssessFines: canReadFines && holds(FINE_KEYS.create),
    canPostFines: canReadFines && holds(FINE_KEYS.create),
    canEditFines: canReadFines && holds(FINE_KEYS.update),
    canWaiveFines: canReadFines && holds(FINE_KEYS.waive),
  };
}
