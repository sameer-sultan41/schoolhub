"use client";

import { useCallback, useState } from "react";

/** Which rows have a signature upload running, by row id; Save waits for all of them. */
export function useUploadingRows() {
  const [rows, setRows] = useState<ReadonlySet<string>>(new Set());

  const setRowUploading = useCallback((rowId: string, uploading: boolean) => {
    setRows((current) => {
      if (current.has(rowId) === uploading) return current;
      const next = new Set(current);
      if (uploading) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  }, []);

  return { isUploading: rows.size > 0, setRowUploading };
}
