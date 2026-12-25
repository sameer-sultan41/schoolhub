"use client";

import { useRef, useState } from "react";
import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { refusalMessage } from "@/features/library/shared/refusal-message";
import { conflictMessage } from "@/lib/conflict-message";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockAuditScanRecord, type StockAuditScanResult } from "@/services";
import {
  STOCK_AUDIT_CODE_FIELD,
  STOCK_AUDIT_DIFFERENCES_RESOURCE,
  STOCK_AUDIT_RECENT_SCANS,
  STOCK_AUDIT_SCAN_RESOURCE,
  STOCK_AUDITS_RESOURCE,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

/** The last scan's result, `null` when it failed: why is in `unrecorded`. */
export interface LastScan {
  id: number;
  result: StockAuditScanResult | null;
}

/** A scan the server refused or never answered: its copy still counts as missing. */
export interface UnrecordedScan {
  id: number;
  code: string;
  message: string;
}

export interface ScanCopiesOptions {
  auditId: string;
  /** After a copy is counted, new or not. */
  onScanned: (copyId: string) => void;
  /** After a code is refused or fails to send. */
  onRefused: (code: string) => void;
}

/** Sends an audit's scans one at a time, in the order they were read. Waiting and failed scans are
 * read from the mutation cache, so leaving the page and coming back loses neither. */
export function useScanCopies({ auditId, onScanned, onRefused }: ScanCopiesOptions) {
  const t = useTranslations("library.stockAudits.scan");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const sequenceRef = useRef(0);
  const [last, setLast] = useState<LastScan | null>(null);
  const [recorded, setRecorded] = useState<StockAuditScanRecord[]>([]);

  const mutationKey = queryKeys.detail(LIBRARY_QUERY_MODULE, STOCK_AUDIT_SCAN_RESOURCE, auditId);
  const waitingCount = useIsMutating({ mutationKey });
  const failed = useMutationState({
    filters: { mutationKey, status: "error" },
    select: ({ mutationId, state }) => ({
      id: mutationId,
      code: state.variables as string,
      error: state.error,
    }),
  });

  function report(result: StockAuditScanResult | null) {
    sequenceRef.current += 1;
    setLast({ id: sequenceRef.current, result });
  }

  function forgetFailed(isMatch: (scan: { id: number; code: string }) => boolean) {
    const cache = queryClient.getMutationCache();
    for (const scan of cache.findAll({ mutationKey, status: "error" })) {
      if (isMatch({ id: scan.mutationId, code: scan.state.variables as string })) {
        cache.remove(scan);
      }
    }
  }

  const mutation = useMutation({
    mutationKey,
    mutationFn: (code: string) => Services.stockAudits.scanCopy(auditId, code),
    scope: { id: mutationKey.join(":") },
    // A failed scan stays listed until it is scanned again or dismissed.
    gcTime: Infinity,
    onSuccess: (result, code) => {
      const { scan, isRepeat } = result;
      report(result);
      if (!isRepeat) setRecorded((current) => [scan, ...current]);
      forgetFailed((earlier) => earlier.code === code || earlier.code === scan.accession_no);
      onScanned(scan.book_copy_id);
    },
    onError: (error, code) => {
      report(null);
      // The same code refused twice is listed once, with its latest reason.
      forgetFailed((earlier) => earlier.code === code);
      onRefused(code);
      const conflict = conflictMessage(error);
      if (conflict !== undefined) {
        // The audit was closed elsewhere: this panel goes away once that is read.
        toast.error(conflict);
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

  const unrecorded: UnrecordedScan[] = failed.map(({ id, code, error }) => ({
    id,
    code,
    message:
      refusalMessage(error) ??
      resolveErrorMessage(error, tErrors, t("failed"), STOCK_AUDIT_CODE_FIELD),
  }));

  return {
    scan: (code: string) => {
      mutation.mutate(code);
    },
    last,
    /** Scans sent or queued with no answer yet; those read offline wait for a connection. */
    waitingCount,
    unrecorded,
    dismiss: (id: number) => {
      forgetFailed((scan) => scan.id === id);
    },
    /** New copies since the page opened. */
    recordedCount: recorded.length,
    recent: recorded.slice(0, STOCK_AUDIT_RECENT_SCANS),
  };
}

export type ScanCopies = ReturnType<typeof useScanCopies>;
