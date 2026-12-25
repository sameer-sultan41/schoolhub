"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services } from "@/services";
import { STOCK_AUDIT_MARKS_MAX } from "@/services/modules/library/stock-audits/stock-audits-constant";
import {
  buildStockAuditClose,
  countMarks,
  marksOverLimit,
  stockAuditRefusal,
} from "@/services/modules/library/stock-audits/stock-audits-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { MISSING_MARK_LABEL_KEY } from "./stock-audit-labels";
import type { MissingMarks } from "./use-missing-marks";

export interface CloseAuditCardProps {
  auditId: string;
  /** How many copies are missing, or `null` until that is known: the audit can't close then. */
  missingCount: number | null;
  missingMarks: MissingMarks;
}

/** Closes an audit with the choice made for each missing copy, after a confirmation that counts
 * them. More copies than one close takes is held back here. */
export function CloseAuditCard({ auditId, missingCount, missingMarks }: CloseAuditCardProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { marks, clearMark } = missingMarks;

  const counts = countMarks(marks);
  const left = Math.max(0, (missingCount ?? 0) - counts.lost - counts.withdrawn);
  const overLimit = marksOverLimit(marks);

  const close = useConfirmAction({
    mutationFn: async () => {
      try {
        return await Services.stockAudits.closeAudit(auditId, buildStockAuditClose(marks));
      } finally {
        // A refusal means the audit or its copies changed, so both outcomes read them again.
        invalidate();
      }
    },
    onSuccess: () => {
      toast.success(t("stockAudits.close.closed"));
      setConfirmOpen(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: stockAuditRefusal,
  });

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
                    clearMark(copyId);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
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
          disabled={missingCount === null || overLimit.length > 0}
          onClick={() => {
            setConfirmOpen(true);
          }}
        >
          {t("stockAudits.close.action")}
        </Button>
        <ResponsiveAlertDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t("stockAudits.close.confirmTitle")}
          description={t("stockAudits.close.confirmDescription")}
          confirmLabel={t("stockAudits.close.action")}
          onConfirm={close.confirm}
          isPending={close.isPending}
          error={close.error ?? undefined}
          variant="destructive"
        >
          <ul className="list-disc space-y-1 ps-5 text-sm text-foreground">
            <li>{t("stockAudits.close.counts.lost", { count: counts.lost })}</li>
            <li>{t("stockAudits.close.counts.withdrawn", { count: counts.withdrawn })}</li>
            <li>{t("stockAudits.close.counts.left", { count: left })}</li>
          </ul>
        </ResponsiveAlertDialog>
      </CardContent>
    </Card>
  );
}
