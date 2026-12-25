"use client";

import { useMutation } from "@tanstack/react-query";

import { Services, type MissingCopyMarks } from "@/services";
import {
  STOCK_AUDIT_CHECK_PAGE_SIZE,
  STOCK_AUDIT_CHECK_PAGES_MAX,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import type { MissingMarks } from "./use-missing-marks";

interface MissingCheck {
  missingCount: number;
  /** Marked copies that are no longer missing. */
  outdated: { copyId: string; accessionNo: string }[];
}

/** Reads the missing copies until every marked one is found. Past the page limit nothing is called
 * outdated, and the server's own check decides. */
async function checkMissing(auditId: string, marks: MissingCopyMarks): Promise<MissingCheck> {
  const unseen = new Map(marks);
  for (let page = 1; ; page += 1) {
    const { items, counts, pagination } = await Services.stockAudits.fetchDifferences(auditId, {
      kind: "missing",
      page,
      pageSize: STOCK_AUDIT_CHECK_PAGE_SIZE,
    });
    for (const copy of items) unseen.delete(copy.id);
    if (unseen.size === 0 || page >= (pagination?.total_pages ?? 1)) {
      const outdated = [...unseen].map(([copyId, { accessionNo }]) => ({ copyId, accessionNo }));
      return { missingCount: counts.missing, outdated };
    }
    if (page >= STOCK_AUDIT_CHECK_PAGES_MAX) return { missingCount: counts.missing, outdated: [] };
  }
}

/** The read behind the close confirmation, started when that opens. It is a mutation and not a
 * query because a cached or earlier answer must never stand in for it. */
export function useCloseCheck(auditId: string, { marks, clearMarks }: MissingMarks) {
  return useMutation({
    mutationFn: () => checkMissing(auditId, marks),
    onSuccess: ({ outdated }) => {
      clearMarks(outdated.map(({ copyId }) => copyId));
    },
  });
}

export type CloseCheck = ReturnType<typeof useCloseCheck>;
