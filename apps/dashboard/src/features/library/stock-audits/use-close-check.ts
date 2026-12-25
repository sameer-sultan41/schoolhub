"use client";

import { useMutation } from "@tanstack/react-query";

import { Services, type MissingCopyMarks, type StockAuditDifferencePage } from "@/services";
import {
  STOCK_AUDIT_CHECK_PAGE_SIZE,
  STOCK_AUDIT_CHECK_PAGES_MAX,
  STOCK_AUDIT_CHECK_TRIES_MAX,
  STOCK_AUDIT_DIFFERENCES,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import type { MissingMarks } from "./use-missing-marks";

interface MissingCheck {
  missingCount: number;
  /** Marked copies that are no longer missing. */
  outdated: { copyId: string; accessionNo: string }[];
}

type ListSizes = StockAuditDifferencePage["counts"];

const haveMoved = (before: ListSizes, after: ListSizes) =>
  STOCK_AUDIT_DIFFERENCES.some((kind) => before[kind] !== after[kind]);

/** Reads the missing copies until every marked one is found. A list that changes between two pages
 * can hide a copy from both, so the read starts again. Past either limit nothing is called
 * outdated, and the server's own check decides. */
async function checkMissing(auditId: string, marks: MissingCopyMarks): Promise<MissingCheck> {
  const unseen = new Map(marks);
  let page = 1;
  let tries = 1;
  let before: ListSizes | null = null;
  for (let reads = 1; ; reads += 1) {
    const { items, counts, pagination } = await Services.stockAudits.fetchDifferences(auditId, {
      kind: "missing",
      page,
      pageSize: STOCK_AUDIT_CHECK_PAGE_SIZE,
    });
    for (const copy of items) unseen.delete(copy.id);
    const missingCount = counts.missing;
    if (unseen.size === 0) return { missingCount, outdated: [] };

    const isMoved: boolean = before !== null && haveMoved(before, counts);
    if (!isMoved && page >= (pagination?.total_pages ?? 1)) {
      const outdated = [...unseen].map(([copyId, { accessionNo }]) => ({ copyId, accessionNo }));
      return { missingCount, outdated };
    }
    if (reads >= STOCK_AUDIT_CHECK_PAGES_MAX || (isMoved && tries >= STOCK_AUDIT_CHECK_TRIES_MAX)) {
      return { missingCount, outdated: [] };
    }
    if (isMoved) tries += 1;
    page = isMoved ? 1 : page + 1;
    before = isMoved ? null : counts;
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
