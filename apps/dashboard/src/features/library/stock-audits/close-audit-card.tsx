"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@schoolhub/ui";

import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { enumLabel } from "@/lib/enum-label";
import { STOCK_AUDIT_MARKS_MAX } from "@/services/modules/library/stock-audits/stock-audits-constant";
import {
  countMarks,
  marksOverLimit,
} from "@/services/modules/library/stock-audits/stock-audits-helper";
import { CloseAuditDialog } from "./close-audit-dialog";
import { OutdatedMarksNote } from "./outdated-marks-note";
import { MISSING_MARK_LABEL_KEY } from "./stock-audit-labels";
import { useCloseCheck } from "./use-close-check";
import type { MissingMarks } from "./use-missing-marks";

export interface CloseAuditCardProps {
  auditId: string;
  missingMarks: MissingMarks;
  /** Scans with no answer yet. */
  waitingCount: number;
  /** Scans that failed and were neither repeated nor dismissed. */
  unrecordedCount: number;
  /** Gives the scan field the focus back, after a cancel or a removed choice. */
  focusCodeField: () => void;
}

/** Closes an audit with the choice made for each missing copy, after a confirmation that counts
 * them. Held back while a scan is not recorded, because its copy would count as missing, and
 * when more copies are marked than one close takes. */
export function CloseAuditCard({
  auditId,
  missingMarks,
  waitingCount,
  unrecordedCount,
  focusCodeField,
}: CloseAuditCardProps) {
  const t = useTranslations("library");
  const blockedId = useId();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const check = useCloseCheck(auditId, missingMarks);
  const { marks, clearMarks } = missingMarks;

  const counts = countMarks(marks);
  const overLimit = marksOverLimit(marks);
  const isScanOpen = waitingCount > 0 || unrecordedCount > 0;

  return (
    <Card>
      <CardHeader className="py-4">
        <CardTitle>{t("stockAudits.close.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("stockAudits.close.hint")}</p>
        {marks.size > 0 && (
          <ul aria-label={t("stockAudits.close.marked")} className="flex flex-wrap gap-2">
            {[...marks].map(([copyId, { mark, accessionNo }]) => (
              <li key={copyId}>
                <RemovableChip
                  label={t("stockAudits.close.markedCopy", {
                    number: accessionNo,
                    mark: enumLabel(t, MISSING_MARK_LABEL_KEY, mark),
                  })}
                  onRemove={() => {
                    clearMarks([copyId]);
                    focusCodeField();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        <OutdatedMarksNote check={check} />
        {overLimit.map((mark) => (
          <Alert key={mark} variant="warning">
            <AlertDescription>
              {t(`stockAudits.close.overLimit.${mark}`, {
                limit: STOCK_AUDIT_MARKS_MAX,
                extra: counts[mark] - STOCK_AUDIT_MARKS_MAX,
              })}
            </AlertDescription>
          </Alert>
        ))}
        <Button
          variant="destructive"
          disabled={isScanOpen || overLimit.length > 0}
          aria-describedby={isScanOpen ? blockedId : undefined}
          onClick={() => {
            check.mutate();
            setConfirmOpen(true);
          }}
        >
          {t("stockAudits.close.action")}
        </Button>
        {isScanOpen && (
          <div id={blockedId} className="space-y-1 text-sm text-foreground">
            {waitingCount > 0 && (
              <p>{t("stockAudits.close.blocked.waiting", { count: waitingCount })}</p>
            )}
            {unrecordedCount > 0 && (
              <p>{t("stockAudits.close.blocked.unrecorded", { count: unrecordedCount })}</p>
            )}
          </div>
        )}
        {confirmOpen && (
          <CloseAuditDialog
            auditId={auditId}
            missingMarks={missingMarks}
            check={check}
            onClose={() => {
              setConfirmOpen(false);
            }}
            onCloseFocus={focusCodeField}
          />
        )}
      </CardContent>
    </Card>
  );
}
