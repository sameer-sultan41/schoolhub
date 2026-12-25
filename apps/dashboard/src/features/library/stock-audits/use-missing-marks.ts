"use client";

import { useCallback, useState } from "react";

import type { MissingCopyMark, MissingCopyMarks, StockAuditCopyRecord } from "@/services";

const NO_MARKS: MissingCopyMarks = new Map();

/** What closing the audit does to each missing copy. A copy with no mark is left as it is. */
export function useMissingMarks() {
  const [marks, setMarks] = useState(NO_MARKS);

  const clearMark = useCallback((copyId: string) => {
    setMarks((current) => {
      if (!current.has(copyId)) return current;
      const next = new Map(current);
      next.delete(copyId);
      return next;
    });
  }, []);

  function setMark(copy: StockAuditCopyRecord, mark: MissingCopyMark | undefined) {
    if (mark === undefined) {
      clearMark(copy.id);
      return;
    }
    setMarks((current) => new Map(current).set(copy.id, { mark, accessionNo: copy.accession_no }));
  }

  return { marks, setMark, clearMark };
}

export type MissingMarks = ReturnType<typeof useMissingMarks>;
