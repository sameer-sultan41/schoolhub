"use client";

import { BOOK_KEYS, CATALOGUE_QUERY_KEY } from "@/features/library/library-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** What the viewer may do with titles, copies and categories. Each action needs the read key too:
 * someone who can't read the catalogue would never see the result. All false while loading. */
export function useBookPermissions() {
  const { data: currentUser } = useCurrentUser();
  const canRead = hasPermission(currentUser, BOOK_KEYS.view);
  return {
    canCreate: canRead && hasPermission(currentUser, BOOK_KEYS.create),
    canUpdate: canRead && hasPermission(currentUser, BOOK_KEYS.update),
    canDelete: canRead && hasPermission(currentUser, BOOK_KEYS.delete),
    canImport: canRead && hasPermission(currentUser, BOOK_KEYS.import),
    canExport: canRead && hasPermission(currentUser, BOOK_KEYS.export),
    canAsk: canRead && hasPermission(currentUser, CATALOGUE_QUERY_KEY),
  };
}
