"use client";

import { useEffect, useState } from "react";

import { useCurrentUser } from "@/hooks/use-current-user";
import { DRAFT_KEY_PREFIX, useSessionStorageState } from "@/hooks/use-session-storage-state";
import type { InventoryStockAuditItemRecord, InventoryStockAuditRecord } from "@/services";
import {
  changedEdits,
  parseCountDraft,
  type CountEdits,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";

/**
 * The counts typed and not saved, with a copy in `sessionStorage` per count and user: the browser's
 * Back button cannot be held, so they are put back when the sheet opens again. The copy goes once
 * nothing is unsaved or the count has ended, and on sign-out.
 */
export function useCountDraft(
  audit: Pick<InventoryStockAuditRecord, "id" | "status">,
  items: readonly InventoryStockAuditItemRecord[],
) {
  const { data: user } = useCurrentUser();
  const key = user ? `${DRAFT_KEY_PREFIX}stock-count:${user.id}:${audit.id}` : null;
  const [stored, setStored] = useSessionStorageState(key);
  const [edits, setEdits] = useState<CountEdits>({});
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [isRestored, setIsRestored] = useState(false);

  if (key !== loadedKey) {
    const draft = changedEdits(items, parseCountDraft(stored));
    setLoadedKey(key);
    setEdits(draft);
    setIsRestored(Object.keys(draft).length > 0);
  } else if (isRestored && Object.keys(edits).length === 0) {
    setIsRestored(false);
  }

  const isKept = audit.status === "counting" && Object.keys(edits).length > 0;
  useEffect(() => {
    if (key !== null && key === loadedKey) setStored(isKept ? JSON.stringify(edits) : null);
  }, [key, loadedKey, setStored, isKept, edits]);

  return { edits, setEdits, isRestored };
}
