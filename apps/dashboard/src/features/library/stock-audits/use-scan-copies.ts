"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { conflictMessage } from "@/lib/conflict-message";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockAuditScanRecord } from "@/services";
import {
  STOCK_AUDIT_CODE_FIELD,
  STOCK_AUDIT_DIFFERENCES_RESOURCE,
  STOCK_AUDIT_RECENT_SCANS,
  STOCK_AUDIT_SCAN_RESOURCE,
  STOCK_AUDITS_RESOURCE,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import { stockAuditRefusal } from "@/services/modules/library/stock-audits/stock-audits-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

/** What the last scan did, to show and announce. */
export type ScanOutcome =
  | { kind: "new" | "repeat"; scan: StockAuditScanRecord }
  | { kind: "error"; code: string; message: string };

export interface ScanCopiesOptions {
  auditId: string;
  /** After a copy is counted, new or not. */
  onScanned: (copyId: string) => void;
  /** After a code is refused or fails to send. */
  onRefused: (code: string) => void;
}

/** Sends an audit's scans one at a time, in the order they were read, and keeps what each did. */
export function useScanCopies({ auditId, onScanned, onRefused }: ScanCopiesOptions) {
  const t = useTranslations("library.stockAudits.scan");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const sequenceRef = useRef(0);
  const [last, setLast] = useState<{ id: number; outcome: ScanOutcome } | null>(null);
  const [recorded, setRecorded] = useState<StockAuditScanRecord[]>([]);

  const mutationKey = queryKeys.detail(LIBRARY_QUERY_MODULE, STOCK_AUDIT_SCAN_RESOURCE, auditId);

  function report(outcome: ScanOutcome) {
    sequenceRef.current += 1;
    setLast({ id: sequenceRef.current, outcome });
  }

  const mutation = useMutation({
    mutationKey,
    mutationFn: (code: string) => Services.stockAudits.scanCopy(auditId, code),
    scope: { id: mutationKey.join(":") },
    onSuccess: ({ scan, isRepeat }) => {
      report({ kind: isRepeat ? "repeat" : "new", scan });
      if (!isRepeat) setRecorded((current) => [scan, ...current]);
      onScanned(scan.book_copy_id);
    },
    onError: (error, code) => {
      const refusal = stockAuditRefusal(error);
      const message =
        refusal ?? resolveErrorMessage(error, tErrors, t("failed"), STOCK_AUDIT_CODE_FIELD);
      report({ kind: "error", code, message });
      onRefused(code);
      if (conflictMessage(error) !== undefined) {
        // The audit was closed elsewhere: this panel goes away once that is read.
        toast.error(message);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.detail(LIBRARY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
        });
      }
    },
    onSettled: () => {
      // The last of a fast run refreshes the lists once for all of them.
      if (queryClient.isMutating({ mutationKey }) > 1) return;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, STOCK_AUDIT_DIFFERENCES_RESOURCE, {
          auditId,
        }),
      });
    },
  });

  return {
    scan: (code: string) => {
      mutation.mutate(code);
    },
    last,
    /** New copies since the page opened. */
    recordedCount: recorded.length,
    recent: recorded.slice(0, STOCK_AUDIT_RECENT_SCANS),
  };
}
