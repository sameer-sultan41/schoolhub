"use client";

import { useTranslations } from "next-intl";
import { Alert, Badge, Button } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import {
  BULK_OUTCOME_BADGE,
  BULK_OUTCOME_KEYS,
  REFUSAL_KEYS,
} from "@/features/transport/shared/transport-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { BulkAssignResult, StudentRecord } from "@/services";

export interface BulkAssignResultsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  results: readonly BulkAssignResult[];
  /** The students the run was made from, for their names. */
  students: readonly StudentRecord[];
  /** `undefined` when the viewer cannot read the setting. */
  needsApproval: boolean | undefined;
}

/** What a bulk run did with each student, and why it left one out. */
export function BulkAssignResults({
  open,
  onOpenChange,
  results,
  students,
  needsApproval,
}: BulkAssignResultsProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const byId = new Map(students.map((student) => [student.id, student]));
  const assigned = results.filter((result) => result.outcome === "assigned").length;

  function reason(result: BulkAssignResult): string | null {
    if (result.outcome === "not_found") return t("refusal.not_found");
    if (result.code === null) return result.message;
    // A code newer than this build: the server's own sentence says more than the code.
    return result.code in REFUSAL_KEYS ? t(REFUSAL_KEYS[result.code]) : result.message;
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t("bulk.results")}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
          <p className="text-sm">{t("bulk.summary", { assigned, total: results.length })}</p>
          {needsApproval !== false && assigned > 0 && (
            <Alert variant="info" appearance="light">
              {t(needsApproval ? "bulk.resultsWait" : "bulk.resultsMayWait")}
            </Alert>
          )}
          <ul aria-label={t("bulk.resultsList")} className="divide-y divide-border">
            {results.map((result) => {
              const student = byId.get(result.student_id);
              const why = reason(result);
              return (
                <li
                  key={result.student_id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {student
                        ? `${student.first_name} ${student.last_name}`
                        : t("bulk.unknownStudent")}
                    </p>
                    {why && <p className="text-muted-foreground">{why}</p>}
                  </div>
                  <Badge
                    variant={enumBadge(BULK_OUTCOME_BADGE, result.outcome, "warning")}
                    appearance="light"
                  >
                    {enumLabel(t, BULK_OUTCOME_KEYS, result.outcome)}
                  </Badge>
                </li>
              );
            })}
          </ul>
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {tCommon("close")}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
