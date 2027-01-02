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

interface Selection {
  matchKey: string;
  reviewed: Reviewed;
  /** Counts the changes, so an answer asked for before one of them is known to be late. */
  revision: number;
  /** Left out of the last "select all": changed since they were ticked. */
  leftOut: number;
}

/**
 * The guardians ticked across pages, each with the version that was on screen. They belong to
 * one `matchKey` (the filters and search): once that changes, nobody is ticked.
 */
export function useReviewedSelection() {
  const [{ matchKey, reviewed, revision, leftOut }, setSelection] = useState<Selection>({
    matchKey: "",
    reviewed: NOBODY,
    revision: 0,
    leftOut: 0,
  });
  const guardians = Object.values(reviewed);

  function change(next: (current: Reviewed) => Reviewed) {
    setSelection((current) => ({
      ...current,
      reviewed: next(current.reviewed),
      revision: current.revision + 1,
      leftOut: 0,
    }));
  }

  return {
    guardians,
    revision,
    leftOut,
    rowSelection: Object.fromEntries(guardians.map(({ id }) => [id, true])),
    /** Called while rendering, with what the list shows now. */
    keepInStep: (currentKey: string, rows: readonly GuardianInvitationRow[]) => {
      if (currentKey !== matchKey) {
        setSelection({
          matchKey: currentKey,
          reviewed: NOBODY,
          revision: revision + 1,
          leftOut: 0,
        });
        return;
      }
      // Somebody changed the row since it was ticked, so it has to be checked again.
      const changed = rows.filter(
        ({ id, version }) => reviewed[id] !== undefined && reviewed[id].version !== version,
      );
      if (changed.length > 0) {
        change((current) => without(current, new Set(changed.map(({ id }) => id))));
      }
    },
    /** The table's ticks: a newly ticked row is on the page, an older one keeps its version. */
    tick: (next: RowSelectionState, rows: readonly GuardianInvitationRow[]) => {
      const kept = guardians.filter(({ id }) => next[id]);
      const added = rows.filter(({ id }) => next[id] && reviewed[id] === undefined);
      change(() => Object.fromEntries([...kept, ...added].map((row) => [row.id, toReviewed(row)])));
    },
    /** Takes everyone in `items`, but not after the ticks or filters changed from `askedAt`, and
     * not somebody ticked before with another version: what was checked is out of date. */
    takeAll: (askedAt: number, items: readonly ReviewedGuardian[]) => {
      setSelection((current) => {
        if (current.revision !== askedAt) return current;
        const unchanged = items.filter(({ id, version }) => {
          const ticked = current.reviewed[id];
          return ticked === undefined || ticked.version === version;
        });
        const kept = new Set(unchanged.map(({ id }) => id));
        return {
          ...current,
          reviewed: Object.fromEntries(unchanged.map((item) => [item.id, toReviewed(item)])),
          revision: current.revision + 1,
          // One who can no longer be invited is not among the items at all.
          leftOut: Object.keys(current.reviewed).filter((id) => !kept.has(id)).length,
        };
      });
    },
    drop: (id: string) => {
      change((current) => without(current, new Set([id])));
    },
    clear: () => {
      change(() => NOBODY);
    },
  };
}
