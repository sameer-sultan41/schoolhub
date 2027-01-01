"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";

import { SessionPicker } from "@/components/academic-session/session-picker";
import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { BulkImportDialog } from "@/components/bulk-import-dialog";
import { LoadErrorCard } from "@/components/load-error-card";
import { InvitationsLink } from "@/features/students/invitations/invitations-link";
import { saveBlob } from "@/lib/helpers";
import { Services } from "@/services";
import { LOCKED_SESSION_STATUSES } from "@/services/modules/school-organization/school-organization-constant";
import {
  STUDENT_IMPORT_DATE_FORMATS,
  STUDENT_IMPORT_JOB_STORAGE_PREFIX,
  STUDENT_IMPORT_OPTIONAL_COLUMNS,
  STUDENT_IMPORT_REQUIRED_COLUMNS,
  STUDENT_IMPORT_TEMPLATE_FILENAME,
} from "@/services/modules/students/students-constant";
import type {
  StudentImportDateFormat,
  StudentImportMode,
} from "@/services/modules/students/students-type";

/** Checks a file of students, shows what it found, then imports the rows that are ready. */
export function StudentImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("students.import");
  const [pickedSessionId, setPickedSessionId] = useState("");
  const [dateFormat, setDateFormat] = useState<StudentImportDateFormat>("iso");
  const { sessions, isError, refetch } = useAcademicSession(pickedSessionId);

  // Only an open year takes new students. A new school's first year isn't current yet, so the
  // only open one is the default too, as it is for the API.
  const openSessions = sessions?.filter(
    (session) => !LOCKED_SESSION_STATUSES.includes(session.status),
  );
  const session =
    openSessions?.find((candidate) => candidate.id === pickedSessionId) ??
    openSessions?.find((candidate) => candidate.is_current) ??
    (openSessions?.length === 1 ? openSessions[0] : undefined);

  const start = (mode: StudentImportMode) => (file: File) =>
    Services.students.triggerStudentImport(file, {
      mode,
      dateFormat,
      academicSessionId: session?.id ?? "",
    });

  return (
    <BulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      module="students"
      title={t("title")}
      description={t("description")}
      requiredColumns={STUDENT_IMPORT_REQUIRED_COLUMNS}
      optionalColumns={STUDENT_IMPORT_OPTIONAL_COLUMNS}
      storageKeyPrefix={STUDENT_IMPORT_JOB_STORAGE_PREFIX}
      start={start("save")}
      checkFirst={{
        start: (file) => {
          // The year shown stays the one checked, even if the school's current year moves.
          setPickedSessionId(session?.id ?? "");
          return start("check")(file);
        },
        importLabel: (count) => t("importReady", { count }),
      }}
      onDownloadTemplate={async () => {
        saveBlob(
          await Services.students.downloadStudentImportTemplate(),
          STUDENT_IMPORT_TEMPLATE_FILENAME,
        );
      }}
      nextStep={<InvitationsLink label="openAfterImport" />}
      canUpload={session !== undefined}
      renderFields={(disabled) =>
        isError ? (
          <LoadErrorCard
            message={t("sessionsFailed")}
            onRetry={() => {
              void refetch();
            }}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <SessionPicker
                sessions={openSessions}
                value={session?.id ?? ""}
                onChange={setPickedSessionId}
                disabled={disabled}
                className="w-full"
              />
              <p className="text-sm text-muted-foreground">
                {t(openSessions?.length === 0 ? "noOpenSession" : "sessionHint")}
              </p>
            </div>
            <DateFormatField value={dateFormat} onChange={setDateFormat} disabled={disabled} />
          </div>
        )
      }
    />
  );
}

function DateFormatField({
  value,
  onChange,
  disabled,
}: {
  value: StudentImportDateFormat;
  onChange: (value: StudentImportDateFormat) => void;
  disabled: boolean;
}) {
  const t = useTranslations("students.import");
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("dateFormat.label")}</Label>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          onChange(next as StudentImportDateFormat);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STUDENT_IMPORT_DATE_FORMATS.map((format) => (
            <SelectItem key={format} value={format}>
              {t(`dateFormat.${format}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-sm text-muted-foreground">{t("dateFormat.hint")}</p>
    </div>
  );
}
