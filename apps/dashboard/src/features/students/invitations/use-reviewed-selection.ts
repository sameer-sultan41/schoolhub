"use client";

import { useState } from "react";
import type { RowSelectionState } from "@tanstack/react-table";

import type { GuardianInvitationRow, ReviewedGuardian } from "@/services";

type Reviewed = Readonly<Record<string, ReviewedGuardian>>;

const NOBODY: Reviewed = {};

function toReviewed({ id, version, has_other_children }: ReviewedGuardian): ReviewedGuardian {
  return { id, version, has_other_children };
}

function without(reviewed: Reviewed, ids: ReadonlySet<string>): Reviewed {
  return Object.fromEntries(Object.entries(reviewed).filter(([id]) => !ids.has(id)));
}

/**
 * The guardians ticked across pages, each with the version that was on screen. They belong to
 * one `matchKey` (the filters and search): once that changes, nobody is ticked.
 */
export function useReviewedSelection() {
  const [{ matchKey, reviewed }, setSelection] = useState({ matchKey: "", reviewed: NOBODY });
  const guardians = Object.values(reviewed);

  return {
    guardians,
    rowSelection: Object.fromEntries(guardians.map(({ id }) => [id, true])),
    /** Called while rendering, with what the list shows now. */
    keepInStep: (currentKey: string, rows: readonly GuardianInvitationRow[]) => {
      if (currentKey !== matchKey) {
        setSelection({ matchKey: currentKey, reviewed: NOBODY });
        return;
      }
      // Somebody changed the row since it was ticked, so it has to be checked again.
      const changed = rows.filter(
        ({ id, version }) => reviewed[id] !== undefined && reviewed[id].version !== version,
      );
      if (changed.length > 0) {
        setSelection({
          matchKey,
          reviewed: without(reviewed, new Set(changed.map(({ id }) => id))),
        });
      }
    },
    /** The table's ticks: a newly ticked row is on the page, an older one keeps its version. */
    tick: (next: RowSelectionState, rows: readonly GuardianInvitationRow[]) => {
      const kept = guardians.filter(({ id }) => next[id]);
      const added = rows.filter(({ id }) => next[id] && reviewed[id] === undefined);
      setSelection({
        matchKey,
        reviewed: Object.fromEntries([...kept, ...added].map((row) => [row.id, toReviewed(row)])),
      });
    },
    /** `forKey` is what was matched when the items were asked for; a late answer is dropped. */
    replaceAll: (forKey: string, items: readonly ReviewedGuardian[]) => {
      setSelection((current) =>
        current.matchKey === forKey
          ? {
              matchKey: forKey,
              reviewed: Object.fromEntries(items.map((item) => [item.id, toReviewed(item)])),
            }
          : current,
      );
    },
    drop: (id: string) => {
      setSelection((current) => ({
        ...current,
        reviewed: without(current.reviewed, new Set([id])),
      }));
    },
    clear: () => {
      setSelection((current) => ({ ...current, reviewed: NOBODY }));
    },
  };
}
