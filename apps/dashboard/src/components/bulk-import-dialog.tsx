"use client";

import {
  useCallback,
  useEffect,
  useId,
  useState,
  type ChangeEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Alert, AlertDescription, Badge, Button, cn, Input, Label, Progress } from "@schoolhub/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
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
import { ImportReport } from "@/components/import-report";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useJobWatch } from "@/hooks/use-job-polling";
import { useSessionStorageState } from "@/hooks/use-session-storage-state";
import { IMPORT_FILE_EXTENSIONS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import type { BackgroundJobRecord, ImportJobResult } from "@/services/modules/jobs/jobs-service";

/** An unfinished job older than this has lost its worker (a full file takes minutes). */
const IMPORT_STALE_AFTER_MS = 60 * 60 * 1000;

type StartImport = (file: File) => Promise<{ jobId: string }>;
type WatchedJob = BackgroundJobRecord & { isStale: boolean };

/** What one check was of: its import sends this file with these answers, whatever changed since. */
interface CheckedFile {
  jobId: string;
  file: File;
  start: StartImport;
}
interface StartedJob {
  jobId: string;
  checked: CheckedFile | null;
}

/** The bytes as they are now: a picked `File` points at the disk, where it may be edited later. */
async function copyFile(file: File): Promise<File> {
  return new File([await file.arrayBuffer()], file.name, { type: file.type });
}

/** Judged by the job's own times when it is read: a killed worker leaves it `running` for good. */
async function fetchImportJob(id: string): Promise<WatchedJob> {
  const job = await Services.jobs.fetchJob(id);
  const since = new Date(job.started_at ?? job.created_at).getTime();
  return { ...job, isStale: Date.now() - since > IMPORT_STALE_AFTER_MS };
}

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
  start: StartImport;
  /** Inputs the import needs besides the file (attendance's session), above the file picker;
   * `disabled` while an upload or a job is under way, as the file picker is. */
  renderFields?: (disabled: boolean) => ReactNode;
  /** False holds Upload back while a required extra field is still empty. Defaults to true. */
  canUpload?: boolean;
  /** Shown above the refused rows when others were created: what became of the ones that worked. */
  partialNote?: string;
  /** Checks the file and shows the report first; `start` then runs from its own button. */
  checkFirst?: { start: StartImport; importLabel: (count: number) => string };
  /** Saves the import's template file. */
  onDownloadTemplate?: () => Promise<void>;
}

/**
 * File picker -> `start` (a `202 + job` import endpoint) -> poll -> per-row result, shared
 * by every module's bulk import. Mirrors `exit-staff-dialog.tsx`'s partial-success handling
 * (a succeeded count and a failed count are never mutually exclusive — the import task
 * commits each row independently).
 *
 * With `checkFirst` it is file -> check -> report -> import -> report. A copy of the checked file
 * is kept only in this mount, so a check reopened after a reload asks for it again.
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
  checkFirst,
  onDownloadTemplate,
}: BulkImportDialogProps) {
  const t = useTranslations("bulkImport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const fileInputId = useId();
  const queryClient = useQueryClient();
  const isCheckedImport = checkFirst !== undefined;

  const [file, setFile] = useState<File | null>(null);
  // A new key empties the file input, which React does not control.
  const [fileInputKey, setFileInputKey] = useState(0);
  const [checked, setChecked] = useState<CheckedFile | null>(null);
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
  // Another mount's check may finish under this one, so the job must be the checked file's own.
  const readyFile = checked?.jobId === jobId ? checked : null;

  const trigger = useMutation({
    mutationFn: (run: () => Promise<StartedJob>) => run(),
    // Also fires if this component unmounted mid-upload (a `useMutation`-level
    // callback, not a `mutate()` one) — the server created the job either way, so it
    // is persisted for the next mount to reconnect to rather than silently lost.
    onSuccess: (started) => {
      setJobId(started.jobId);
      // Uploaded and never read again — don't hold a file of up to 5 MB for the job's
      // whole lifetime. A checked file is sent once more, by its import.
      setFile(null);
      setChecked(started.checked);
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

  const template = useMutation({
    mutationFn: async () => onDownloadTemplate?.(),
    onError: () => {
      toast.error(t("templateFailed"));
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
  } = useJobWatch(module, open ? jobId : null, fetchImportJob, {
    maxDurationMs: checkFirst ? IMPORT_STALE_AFTER_MS : undefined,
    onTimedOut: () => {
      toast.error(checkFirst ? t("stopped") : t("timedOut"));
    },
    onError: () => {
      toast.error(checkFirst ? t("progressLost") : t("failed"));
    },
  });
  const result = job?.status === "succeeded" ? (job.result as ImportJobResult | null) : null;
  const hasFinished = job?.status === "succeeded" || job?.status === "failed";
  const isStale = !hasFinished && (job?.isStale === true || isTimedOut);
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
  const isStopped = isCheckedImport && hasActiveJob && (isPollRefused || isStale);
  const canReconnect = hasActiveJob && !isPollRefused && !isStopped;
  // A server's own error text is untranslated, so an import that checks first never shows it.
  const failureText = checkFirst ? t("stopped") : (job?.error ?? t("failed"));

  const refreshLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(module) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.module("dashboard") });
  }, [queryClient, module]);

  // Depends only on `job` (plus the stable `refreshLists`/`t`) — never on a value
  // derived from `job` inside the body — so `react-hooks/exhaustive-deps` is
  // satisfied without a disable comment. `job`'s reference changes on every poll
  // while running, so this re-runs on each tick, but the status checks below are
  // no-ops until the job actually reaches a terminal state.
  useEffect(() => {
    if (job?.status === "succeeded") {
      const succeededResult = job.result as ImportJobResult | null;
      if (succeededResult && !succeededResult.check_only && succeededResult.succeeded > 0) {
        refreshLists();
      }
    }
    if (job?.status === "failed") {
      toast.error(isCheckedImport ? t("stopped") : (job.error ?? t("failed")));
      // It may have saved rows before it failed.
      if (isCheckedImport) refreshLists();
    }
  }, [job, t, isCheckedImport, refreshLists]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    // Another file needs its own check.
    if (checkFirst) {
      setChecked(null);
      setJobId(null);
    }
  }

  function handleFileClick(event: MouseEvent<HTMLInputElement>) {
    if (!checkFirst) return;
    // A browser reports no change when the same file is picked again after it was corrected.
    event.currentTarget.value = "";
    setFile(null);
    setChecked(null);
  }

  function handleUpload() {
    if (!file) return;
    if (!checkFirst) {
      trigger.mutate(async () => ({ ...(await start(file)), checked: null }));
      return;
    }
    trigger.mutate(async () => {
      const copy = await copyFile(file);
      const { jobId: checkId } = await checkFirst.start(copy);
      return { jobId: checkId, checked: { jobId: checkId, file: copy, start } };
    });
  }

  function handleImportChecked({ file: checkedFile, start: startChecked }: CheckedFile) {
    trigger.mutate(async () => ({ ...(await startChecked(checkedFile)), checked: null }));
  }

  function handleStartAgain() {
    // A job nobody could follow to its end may have saved rows.
    if (isStopped) refreshLists();
    setFile(null);
    setFileInputKey((key) => key + 1);
    setChecked(null);
    setJobId(null);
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
      if (!canReconnect) {
        if (isStopped) refreshLists();
        setChecked(null);
        setJobId(null);
      }
    }
    onOpenChange(next);
  }

  const isBusy = trigger.isPending || (hasActiveJob && !isStopped);
  const readyRows = result?.check_only ? result.succeeded : 0;
  let hint: string | null = null;
  if (result?.check_only && readyRows === 0) {
    hint = result.failed === 0 && result.skipped ? t("nobodyNew") : t("nothingReady");
  } else if (result?.check_only && readyFile === null) hint = t("chooseAgain");

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent closeLabel={t("close")} showCloseButton={!trigger.isPending}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{title}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody
          className={cn("space-y-4", checkFirst && "overflow-y-auto lg:max-h-[65vh] lg:pe-1")}
        >
          <p className="text-sm text-muted-foreground">{description}</p>

          {checkFirst && jobId !== null ? null : (
            <ImportColumns required={requiredColumns} optional={optionalColumns}>
              {onDownloadTemplate ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={template.isPending}
                  onClick={() => {
                    template.mutate();
                  }}
                >
                  <Download aria-hidden="true" />
                  {t("downloadTemplate")}
                </Button>
              ) : null}
            </ImportColumns>
          )}

          {/* A check is of one file with one set of answers, so both stay as they were checked. */}
          {checkFirst && jobId !== null && readyFile === null
            ? null
            : renderFields?.(isBusy || (isCheckedImport && jobId !== null))}

          <div className="space-y-1.5">
            <Label htmlFor={fileInputId}>{t("fields.file")}</Label>
            <Input
              key={fileInputKey}
              id={fileInputId}
              type="file"
              accept={IMPORT_FILE_EXTENSIONS}
              onClick={handleFileClick}
              onChange={handleFileChange}
              disabled={isBusy}
            />
          </div>

          {isPolling && !isStopped ? (
            <div className="space-y-1.5">
              <Progress value={job?.progress ?? 0} />
              <p className="text-xs text-muted-foreground">
                {t(checkFirst ? "working" : "processing", { progress: job?.progress ?? 0 })}
              </p>
            </div>
          ) : null}

          {hasFinished && result ? (
            <ImportReport result={result} detailed={isCheckedImport} partialNote={partialNote} />
          ) : null}
          {hint ? (
            <Alert>
              <AlertDescription>{hint}</AlertDescription>
            </Alert>
          ) : null}

          {job?.status === "failed" ? (
            <Alert variant="destructive">
              <AlertDescription>{failureText}</AlertDescription>
            </Alert>
          ) : null}

          {/* Persistent, not just the one-shot toast the effects above already fired —
              a timeout/poll-error state stays true until the user closes the dialog, so
              the reason the file input is still locked needs to stay visible too. */}
          {isStopped ? (
            <Alert variant="destructive">
              <AlertDescription>{t(isPollRefused ? "cannotFollow" : "stopped")}</AlertDescription>
            </Alert>
          ) : null}
          {hasActiveJob && isError && !isStopped ? (
            <Alert variant="destructive">
              <AlertDescription>{checkFirst ? t("progressLost") : t("failed")}</AlertDescription>
            </Alert>
          ) : null}
          {hasActiveJob && isTimedOut && !isStopped ? (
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
            <Button onClick={handleUpload} disabled={!file || !canUpload || trigger.isPending}>
              {checkFirst ? t("check") : t("upload")}
            </Button>
          ) : null}
          {checkFirst && (hasFinished || isStopped) ? (
            <Button variant="outline" disabled={trigger.isPending} onClick={handleStartAgain}>
              {t("startAgain")}
            </Button>
          ) : null}
          {checkFirst && readyRows > 0 && readyFile !== null ? (
            <Button
              disabled={trigger.isPending}
              onClick={() => {
                handleImportChecked(readyFile);
              }}
            >
              {checkFirst.importLabel(readyRows)}
            </Button>
          ) : null}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** The column names a file's header row must use, and `children` (its template) below them. */
function ImportColumns({
  required,
  optional,
  children,
}: {
  required: readonly string[];
  optional: readonly string[];
  children: ReactNode;
}) {
  const t = useTranslations("bulkImport");
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-foreground">{t("templateTitle")}</p>
      <p className="text-sm text-muted-foreground">{t("templateHint")}</p>
      <div className="flex flex-wrap gap-1.5">
        {required.map((column) => (
          <Badge key={column}>{column}</Badge>
        ))}
        {optional.map((column) => (
          <Badge key={column} variant="outline">
            {column}
          </Badge>
        ))}
      </div>
      {children}
    </div>
  );
}
