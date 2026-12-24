"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Progress, Skeleton } from "@schoolhub/ui";

import { FailureItem, FailureList } from "@/features/certificates/shared/failure-list";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { toBulkGenerateResult } from "@/services/modules/certificate-documents/certificate-documents-helper";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";

/** Each name not already known is one request, so only this many are shown at a time. */
const FAILURES_SHOWN = 20;

export type BulkSubject = "student" | "staff";

export interface BulkPrepareResultProps {
  endedJob: BackgroundJobRecord | undefined;
  progress: number;
  isStalled: boolean;
  isPollRefused: boolean;
  onResume: () => void;
  subject: BulkSubject;
  /** The names already known, by id: the people picked one by one. */
  names: ReadonlyMap<string, string>;
}

/** A bulk preparation's progress, then how many drafts it made and whom it left out, and why. */
export function BulkPrepareResult({
  endedJob,
  progress,
  isStalled,
  isPollRefused,
  onResume,
  subject,
  names,
}: BulkPrepareResultProps) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const [shown, setShown] = useState(FAILURES_SHOWN);

  if (endedJob) {
    const { generated, failures } = toBulkGenerateResult(endedJob.result);
    if (endedJob.status === "failed") {
      return (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{t("failed")}</p>
            {generated > 0 && <p>{t("madeBeforeFailing", { count: generated })}</p>}
          </AlertDescription>
        </Alert>
      );
    }
    return (
      <>
        <div role="status" className="space-y-1 text-sm">
          <p className="font-medium text-foreground">{t("made", { count: generated })}</p>
          {failures.length > 0 && (
            <p className="text-muted-foreground">{t("leftOut", { count: failures.length })}</p>
          )}
        </div>
        {failures.length > 0 && (
          <FailureList label={t("leftOutLabel")}>
            {failures.slice(0, shown).map(({ subjectId, message }) => (
              <FailureItem
                key={subjectId}
                name={names.get(subjectId) ?? <PersonName subject={subject} personId={subjectId} />}
                reason={message || t("noReason")}
              />
            ))}
          </FailureList>
        )}
        {failures.length > shown && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setShown((count) => count + FAILURES_SHOWN);
            }}
          >
            {t("showMore", { count: failures.length - shown })}
          </Button>
        )}
      </>
    );
  }

  if (isStalled || isPollRefused) {
    return (
      <div role="status" className="space-y-3 text-sm">
        <p>{t(isPollRefused ? "pollRefused" : "stalled")}</p>
        {isStalled && (
          <Button type="button" variant="outline" onClick={onResume}>
            {t("checkAgain")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">
        {t("running", { progress })}
      </p>
      <Progress value={progress} aria-label={t("progressLabel")} />
      <p className="text-xs text-muted-foreground">{t("canClose")}</p>
    </div>
  );
}

function PersonName({ subject, personId }: { subject: BulkSubject; personId: string }) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const isStudent = subject === "student";
  const person = useQuery<{ first_name: string; last_name: string }>({
    queryKey: isStudent
      ? queryKeys.detail(STUDENTS_QUERY_MODULE, "students", personId)
      : queryKeys.detail(STAFF_QUERY_MODULE, "staff", personId),
    queryFn: () =>
      isStudent
        ? Services.students.fetchStudentById(personId)
        : Services.staff.fetchStaffById(personId),
  });
  if (person.data) return `${person.data.first_name} ${person.data.last_name}`;
  if (person.isError) return t(isStudent ? "unnamedStudent" : "unnamedStaff");
  return <Skeleton className="h-4 w-32" />;
}
