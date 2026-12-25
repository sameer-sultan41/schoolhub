"use client";

import { useCallback, useState } from "react";

import type { MissingCopyMark, MissingCopyMarks, StockAuditCopyRecord } from "@/services";

const NO_MARKS: MissingCopyMarks = new Map();

/** What closing the audit does to each missing copy. A copy with no mark is left as it is. */
export function useMissingMarks() {
  const [marks, setMarks] = useState(NO_MARKS);

  const clearMarks = useCallback((copyIds: readonly string[]) => {
    setMarks((current) => {
      if (!copyIds.some((copyId) => current.has(copyId))) return current;
      const next = new Map(current);
      for (const copyId of copyIds) next.delete(copyId);
      return next;
    });
  }, []);

  function setMark(copy: StockAuditCopyRecord, mark: MissingCopyMark | undefined) {
    if (mark === undefined) {
      clearMarks([copy.id]);
      return;
    }
    setMarks((current) => new Map(current).set(copy.id, { mark, accessionNo: copy.accession_no }));
  }

  return { marks, setMark, clearMarks };
}

export type MissingMarks = ReturnType<typeof useMissingMarks>;
