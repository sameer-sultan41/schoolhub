"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";
import { GraduationCap, Plus, Users, type LucideIcon } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { BulkImportDialog } from "@/components/bulk-import-dialog";
import { StatChip } from "@/components/stat-chip";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useJobFileDownload } from "@/hooks/use-job-file-download";
import { useUrlParams } from "@/hooks/use-url-params";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  STUDENT_EXPORT_FILENAME,
  STUDENT_IMPORT_JOB_STORAGE_PREFIX,
  STUDENT_IMPORT_OPTIONAL_COLUMNS,
  STUDENT_IMPORT_PERMISSION,
  STUDENT_IMPORT_REQUIRED_COLUMNS,
  STUDENT_IMPORT_URL_PARAM,
  STUDENT_IMPORT_URL_VALUE,
  STUDENT_WITHDRAWABLE_STATUS,
} from "@/services/modules/students/students-constant";
import { StudentCreateStepper } from "./student-create-stepper";

type StatChipState =
  { status: "loading" } | { status: "unavailable" } | { status: "ready"; value: string };

/**
 * Three states, not `/staff`'s simpler pending-and-error-both-show-"—" collapse: a
 * skeleton while pending keeps that state distinguishable from a genuine failure (the
 * original `StatCard` this replaces drew the same distinction). `unavailableLabel` is
 * `t("stats.unavailable")`, which already reads as "—" in both locales — so the error
 * state's visible text is unchanged, only no longer reachable while still loading.
 *
 * The shared `StatChip` (`@/components/stat-chip`) is purely presentational — icon,
 * value, label, no loading concept of its own — so the loading/unavailable/ready
 * branching lives here, the caller, and only a `Skeleton` or a real string ever
 * reaches it.
 */
function StudentStatChip({
  icon,
  label,
  state,
  unavailableLabel,
}: {
  icon: LucideIcon;
  label: string;
  state: StatChipState;
  unavailableLabel: string;
}) {
  const Icon = icon;
  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-1.5">
        <Icon className="size-3.5 text-primary" aria-hidden="true" />
        <Skeleton className="h-4 w-6" />
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
    );
  }
  return (
    <StatChip
      icon={icon}
      value={state.status === "unavailable" ? unavailableLabel : state.value}
      label={label}
    />
  );
}

/**
 * The `/students` toolbar: two live headcounts (total, active), Export CSV, Import CSV and
 * the New Student action. Each count is its own `useQuery` — `pageSize: 1` reads the
 * server's reported `total_count` without draining the list, same pattern as `/staff`'s
 * own toolbar counts — rather than reusing the directory table's own query, which reflects
 * whatever filter the viewer currently has active.
 */
export function StudentToolbar() {
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const t = useTranslations("students");
  const tCommon = useTranslations("common");

  const totalQuery = useQuery({
    queryKey: queryKeys.list("students", "students", { statsAll: true }),
    queryFn: () => Services.students.fetchStudentsPage({ page: 1, pageSize: 1 }),
  });
  const activeQuery = useQuery({
    queryKey: queryKeys.list("students", "students", { statsActive: true }),
    queryFn: () =>
      Services.students.fetchStudentsPage({
        page: 1,
        pageSize: 1,
        status: STUDENT_WITHDRAWABLE_STATUS,
      }),
  });
  function statChipState(query: typeof totalQuery): StatChipState {
    if (query.isPending) return { status: "loading" };
    if (query.isError) return { status: "unavailable" };
    // `query.data` is narrowed non-nullish by the two guards above (TanStack Query's result
    // type discriminates on isPending/isError) — only `.pagination` itself is still optional.
    const count = query.data.pagination?.total_count;
    return count === undefined
      ? { status: "unavailable" }
      : { status: "ready", value: count.toLocaleString() };
  }

  const { data: currentUser, isError: isCurrentUserError } = useCurrentUser();
  const canCreate = hasPermission(currentUser, "students.student.create");
  const canExport = hasPermission(currentUser, "students.student.export");
  const canImport = hasPermission(currentUser, STUDENT_IMPORT_PERMISSION);

  // `?import=1` (the onboarding wizard's students step) opens the import dialog, for a holder of
  // the import key only, once the user's keys are known; then the key leaves the URL so a reload
  // or a shared link doesn't reopen it. State is adjusted during render, not in an effect.
  const { searchParams, setParams } = useUrlParams();
  const importRequested =
    searchParams.get(STUDENT_IMPORT_URL_PARAM) === STUDENT_IMPORT_URL_VALUE &&
    currentUser !== undefined;
  const [importParamSeen, setImportParamSeen] = useState(false);
  if (importRequested && !importParamSeen) {
    setImportParamSeen(true);
    if (canImport) setImportOpen(true);
  } else if (!importRequested && importParamSeen) {
    setImportParamSeen(false);
  }
  useEffect(() => {
    if (importRequested) setParams({ [STUDENT_IMPORT_URL_PARAM]: null });
  }, [importRequested, setParams]);
  // Fail closed, as the sidebar's own module gate does: the button stays disabled until
  // the user's permissions are actually known (the API enforces regardless), and the
  // `title` says why rather than leaving a dead button unexplained.
  const permissionsUnknownTitle = currentUser
    ? undefined
    : isCurrentUserError
      ? tCommon("permissionsLoadFailed")
      : tCommon("permissionsLoading");
  const exportTitle =
    permissionsUnknownTitle ?? (canExport ? undefined : t("export.permissionTitle"));
  const importTitle =
    permissionsUnknownTitle ?? (canImport ? undefined : t("import.permissionTitle"));

  const exportJob = useJobFileDownload({
    module: "students",
    start: () => Services.students.triggerStudentExport(),
    fetchDownloadUrl: ({ jobId }) => Services.students.fetchExportUrl(jobId),
    filename: STUDENT_EXPORT_FILENAME,
    messages: {
      startFailed: t("export.startFailed"),
      downloadFailed: t("export.downloadFailed"),
      timedOut: t("export.timedOut"),
      failed: t("export.failed"),
      success: () => t("export.success"),
    },
  });

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          inline
          description={
            <div className="flex w-fit shrink-0 flex-nowrap items-center gap-3 rounded-lg border border-border bg-muted/40 px-2.5 py-1">
              <StudentStatChip
                icon={Users}
                label={t("stats.total")}
                state={statChipState(totalQuery)}
                unavailableLabel={t("stats.unavailable")}
              />
              <div className="h-4 w-px bg-border" aria-hidden="true" />
              <StudentStatChip
                icon={GraduationCap}
                label={t("stats.active")}
                state={statChipState(activeQuery)}
                unavailableLabel={t("stats.unavailable")}
              />
            </div>
          }
        />
        <ToolbarActions>
          {/* On a wrapping `<span>`, not the `Button`: `buttonVariants` bakes
              `disabled:pointer-events-none` into every variant, and a disabled button would
              never receive the hover that shows its own `title`. */}
          <span title={exportTitle}>
            <Button
              variant="outline"
              disabled={!canExport || exportJob.isBusy}
              onClick={() => {
                exportJob.run();
              }}
            >
              {exportJob.isBusy
                ? t("export.exporting")
                : exportJob.isStalled
                  ? t("export.checkStatus")
                  : t("export.button")}
            </Button>
          </span>
          <span title={importTitle}>
            <Button
              variant="outline"
              disabled={!canImport}
              onClick={() => {
                setImportOpen(true);
              }}
            >
              {t("import.button")}
            </Button>
          </span>
          <span title={permissionsUnknownTitle}>
            <Button
              variant="primary"
              className="transition-transform duration-200 hover:scale-[1.03] active:scale-[0.97]"
              onClick={() => {
                setAddDialogOpen(true);
              }}
              disabled={!canCreate}
            >
              <Plus className="transition-transform duration-200 group-hover:scale-125" />
              {t("actions.create")}
            </Button>
          </span>
        </ToolbarActions>
      </Toolbar>
      <StudentCreateStepper open={addDialogOpen} onOpenChange={setAddDialogOpen} />
      <BulkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        module="students"
        title={t("import.title")}
        description={t("import.description")}
        requiredColumns={STUDENT_IMPORT_REQUIRED_COLUMNS}
        optionalColumns={STUDENT_IMPORT_OPTIONAL_COLUMNS}
        storageKeyPrefix={STUDENT_IMPORT_JOB_STORAGE_PREFIX}
        start={Services.students.triggerStudentImport}
      />
    </>
  );
}
