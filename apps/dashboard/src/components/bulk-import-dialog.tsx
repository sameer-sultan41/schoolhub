"use client";

import { useEffect, useId, useState, type ChangeEvent, type ReactNode } from "react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Label,
  Progress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@schoolhub/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useJobPolling } from "@/hooks/use-job-polling";
import { useSessionStorageState } from "@/hooks/use-session-storage-state";
import { IMPORT_FILE_EXTENSIONS } from "@/lib/constants";
import { NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError } from "@/services";
import type { ImportJobResult, ImportRowError } from "@/services/modules/jobs/jobs-service";

export interface BulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Query-key root: the job watch's, and what a successful import invalidates (plus "dashboard"). */
  module: string;
  title: string;
  description: string;
  requiredColumns: readonly string[];
  optionalColumns: readonly string[];
  /** Per-module sessionStorage prefix; the signed-in user's id is appended. */
  storageKeyPrefix: string;
  start: (file: File) => Promise<{ jobId: string }>;
  /** Inputs the import needs besides the file (attendance's session), above the file picker;
   * `disabled` while an upload or a job is under way, as the file picker is. */
  renderFields?: (disabled: boolean) => ReactNode;
  /** False holds Upload back while a required extra field is still empty. Defaults to true. */
  canUpload?: boolean;
  /** Shown above the refused rows when others were created: what became of the ones that worked. */
  partialNote?: string;
}

/**
 * File picker -> `start` (a `202 + job` import endpoint) -> poll -> per-row result, shared
 * by every module's bulk import. Mirrors `exit-staff-dialog.tsx`'s partial-success handling
 * (a succeeded count and a failed count are never mutually exclusive — the import task
 * commits each row independently).
 */
export function BulkImportDialog({
  open,
  onOpenChange,
  module,
  title,
  description,
  requiredColumns,
  optionalColumns,
  storageKeyPrefix,
  start,
  renderFields,
  canUpload = true,
  partialNote,
}: BulkImportDialogProps) {
  const t = useTranslations("bulkImport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const fileInputId = useId();
  const queryClient = useQueryClient();

  const [file, setFile] = useState<File | null>(null);
  // This mount's own job, plus a sessionStorage copy of it: "Run in background" must
  // survive closing the dialog, navigating away and back, or a reload, so reopening
  // reconnects to the job instead of a blank slate. The state stays primary — where
  // storage is unavailable the dialog still works within one mount.
  const { data: currentUser } = useCurrentUser();
  const [mountJobId, setMountJobId] = useState<string | null>(null);
  const [storedJobId, setStoredJobId] = useSessionStorageState(
    currentUser ? `${storageKeyPrefix}${currentUser.id}` : null,
  );
  const jobId = mountJobId ?? storedJobId;
  function setJobId(next: string | null) {
    setMountJobId(next);
    setStoredJobId(next);
  }

  const trigger = useMutation({
    mutationFn: (selected: File) => start(selected),
    // Also fires if this component unmounted mid-upload (a `useMutation`-level
    // callback, not a `mutate()` one) — the server created the job either way, so it
    // is persisted for the next mount to reconnect to rather than silently lost.
    onSuccess: (result) => {
      setJobId(result.jobId);
      // Uploaded and never read again — don't hold a file of up to 5 MB for the job's
      // whole lifetime.
      setFile(null);
    },
    onError: (error: unknown) => {
      // A field-level detail (e.g. the size-cap check's `{"file": "Import file
      // exceeds..."}`, a real `domain_rule_violation`) is the useful text; the code's
      // own mapped message ("That action isn't allowed right now.") is deliberately
      // generic because that one code covers many unrelated business rules. Prefer
      // the field detail, then the code mapping, then the raw message — never invent
      // one (Hard Rule 4).
      toast.error(resolveErrorMessage(error, tErrors, t("startFailed"), "file"));
    },
  });

  // `open ? jobId : null` is what actually stops polling on close — `useJobPolling`
  // skips its query the instant this collapses to null, regardless of what `jobId`
  // still holds — and reopening on the same `jobId` starts a fresh watch of it.
  const {
    job,
    isPolling,
    isTimedOut,
    isError,
    error: pollError,
  } = useJobPolling(module, open ? jobId : null, {
    onTimedOut: () => {
      toast.error(t("timedOut"));
    },
    onError: () => {
      toast.error(t("failed"));
    },
  });
  const result = job?.status === "succeeded" ? (job.result as ImportJobResult | null) : null;
  const hasFinished = job?.status === "succeeded" || job?.status === "failed";
  // True from the moment a job is triggered until it reaches a REAL terminal state —
  // deliberately broader than `isPolling`, which already reads `false` once
  // `isTimedOut`/`isError` flips. Without this, the file input and Upload button
  // re-enable the instant a poll times out or errors, even though the import is still
  // running server-side (or its status is simply unknown) — a re-click there would
  // start a second, redundant import of the same rows rather than actually retrying
  // anything.
  const hasActiveJob = jobId !== null && !hasFinished;
  // Worth reconnecting to after a close — unless the server definitively refused the
  // poll (a 404/403, not a network blip or 5xx that outlasted the retries): then there
  // is nothing left to reconnect to, and keeping it would lock this tab's imports.
  const isPollRefused = isError && !(pollError instanceof ApiError && pollError.isTransient);
  const canReconnect = hasActiveJob && !isPollRefused;

  // Depends only on `job` (plus the stable `queryClient`/`t`/`module`) — never on a value
  // derived from `job` inside the body — so `react-hooks/exhaustive-deps` is
  // satisfied without a disable comment. `job`'s reference changes on every poll
  // while running, so this re-runs on each tick, but the status checks below are
  // no-ops until the job actually reaches a terminal state.
  useEffect(() => {
    if (job?.status === "succeeded") {
      const succeededResult = job.result as ImportJobResult | null;
      if (succeededResult && succeededResult.succeeded > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.module(module) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.module("dashboard") });
      }
    }
    if (job?.status === "failed") {
      toast.error(job.error ?? t("failed"));
    }
  }, [job, queryClient, t, module]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
  }

  function handleImportClick() {
    if (file) trigger.mutate(file);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      // The upload can't be abandoned: aborting the request wouldn't stop a job the
      // server may already have created, so every close path waits it out — the
      // footer's disabled button, the hidden X, and this early return for
      // Escape/overlay clicks.
      if (trigger.isPending) return;
      setFile(null);
      trigger.reset();
      // "Run in background" keeps the job (in state and in sessionStorage) so
      // reopening reconnects to it; anything else closes to a fresh dialog.
      if (!canReconnect) setJobId(null);
    }
    onOpenChange(next);
  }

  const isBusy = trigger.isPending || hasActiveJob;

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent closeLabel={t("close")} showCloseButton={!trigger.isPending}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{title}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="space-y-4">
          <p className="text-sm text-muted-foreground">{description}</p>

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-foreground">{t("templateTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("templateHint")}</p>
            <div className="flex flex-wrap gap-1.5">
              {requiredColumns.map((column) => (
                <Badge key={column}>{column}</Badge>
              ))}
              {optionalColumns.map((column) => (
                <Badge key={column} variant="outline">
                  {column}
                </Badge>
              ))}
            </div>
          </div>

          {renderFields?.(isBusy)}

          <div className="space-y-1.5">
            <Label htmlFor={fileInputId}>{t("fields.file")}</Label>
            <Input
              id={fileInputId}
              type="file"
              accept={IMPORT_FILE_EXTENSIONS}
              onChange={handleFileChange}
              disabled={isBusy}
            />
          </div>

          {isPolling ? (
            <div className="space-y-1.5">
              <Progress value={job?.progress ?? 0} />
              <p className="text-xs text-muted-foreground">
                {t("processing", { progress: job?.progress ?? 0 })}
              </p>
            </div>
          ) : null}

          {hasFinished && result ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">
                  {t("summarySucceeded", { count: result.succeeded })}
                </Badge>
                {result.failed > 0 ? (
                  <Badge variant="destructive">
                    {t("summaryFailed", { count: result.failed })}
                  </Badge>
                ) : null}
                {result.skipped ? (
                  <Badge variant="secondary">
                    {t("summarySkipped", { count: result.skipped })}
                  </Badge>
                ) : null}
              </div>
              {partialNote && result.succeeded > 0 && result.failed > 0 ? (
                <p className="text-sm text-muted-foreground">{partialNote}</p>
              ) : null}
              <ImportRowsTable rows={result.errors} />
              {result.skipped_rows && result.skipped_rows.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-foreground">{t("skippedTitle")}</p>
                  <ImportRowsTable rows={result.skipped_rows} />
                </div>
              ) : null}
            </div>
          ) : null}

          {job?.status === "failed" ? (
            <Alert variant="destructive">
              <AlertDescription>{job.error ?? t("failed")}</AlertDescription>
            </Alert>
          ) : null}

          {/* Persistent, not just the one-shot toast the effects above already fired —
              a timeout/poll-error state stays true until the user closes the dialog, so
              the reason the file input is still locked needs to stay visible too. */}
          {hasActiveJob && isError ? (
            <Alert variant="destructive">
              <AlertDescription>{t("failed")}</AlertDescription>
            </Alert>
          ) : null}
          {hasActiveJob && isTimedOut ? (
            <Alert variant="warning">
              <AlertDescription>{t("timedOut")}</AlertDescription>
            </Alert>
          ) : null}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              handleOpenChange(false);
            }}
            disabled={trigger.isPending}
          >
            {/* Three distinct labels, not two: "Cancel" before any job exists (there is
                genuinely nothing to cancel yet); "Run in background" while one is
                worth reconnecting to (polling, timed out, or a transient poll error) —
                this dialog has no real cancel action once a job starts, so the label
                says what closing actually does: the job keeps running and reopening
                picks it back up; "Close" once finished or refused, when closing really
                does drop it. "Run in background" also keeps this button's accessible
                name distinct from the dialog's own built-in X button
                (`closeLabel={t("close")}` — same "Close" text) while a job is active;
                both saying "Close" only once it's over is a harmless duplication, not a
                live ambiguity. */}
            {jobId === null ? tCommon("cancel") : canReconnect ? t("runInBackground") : t("close")}
          </Button>
          {jobId === null ? (
            <Button onClick={handleImportClick} disabled={!file || !canUpload || trigger.isPending}>
              {t("upload")}
            </Button>
          ) : null}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** The rows an import didn't add, each with its column and reason; nothing for no rows. */
function ImportRowsTable({ rows }: { rows: readonly ImportRowError[] }) {
  const t = useTranslations("bulkImport");
  if (rows.length === 0) return null;
  return (
    // `max-h-[40vh] overflow-y-auto` alongside the horizontal scroll: a long list (one row per
    // bad import row) would otherwise grow the dialog unbounded, and the dialog's
    // max-h-[90vh]/overflow-hidden safety net would silently clip its tail.
    <div className="max-h-[40vh] overflow-x-auto overflow-y-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("errorTable.row")}</TableHead>
            <TableHead>{t("errorTable.field")}</TableHead>
            <TableHead>{t("errorTable.issue")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={`${row.row}-${index}`}>
              <TableCell className="tabular-nums">{row.row}</TableCell>
              <TableCell>
                {row.field === NON_FIELD ? t("errorTable.wholeRow") : row.field}
              </TableCell>
              <TableCell>{row.issue}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
