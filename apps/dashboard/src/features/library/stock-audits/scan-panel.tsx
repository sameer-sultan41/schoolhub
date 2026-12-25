"use client";

import { useId, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@schoolhub/ui";
import { ScanBarcode } from "lucide-react";

import { STOCK_AUDIT_CODE_MAX } from "@/services/modules/library/stock-audits/stock-audits-constant";
import { useScanCopies, type ScanOutcome } from "./use-scan-copies";

export interface ScanPanelProps {
  auditId: string;
  onScanned: (copyId: string) => void;
}

/** The scan field of an open audit, for a barcode scanner that types a code and presses Enter.
 * The field keeps the focus and is never disabled, so the next book can be scanned at once. */
export function ScanPanel({ auditId, onScanned }: ScanPanelProps) {
  const t = useTranslations("library.stockAudits.scan");
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const { scan, last, recordedCount, recent } = useScanCopies({
    auditId,
    onScanned,
    onRefused: (code) => {
      const input = inputRef.current;
      // A code typed since then is not written over.
      if (!input || input.value !== "") return;
      input.value = code;
      input.select();
    },
  });

  return (
    <Card>
      <CardHeader className="py-4">
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const input = inputRef.current;
            if (!input) return;
            const code = input.value.trim();
            input.value = "";
            input.focus();
            if (code !== "") scan(code);
          }}
        >
          <Label htmlFor={inputId}>{t("label")}</Label>
          <div className="flex flex-wrap gap-2.5">
            <Input
              ref={inputRef}
              id={inputId}
              dir="ltr"
              className="min-w-48 flex-1"
              maxLength={STOCK_AUDIT_CODE_MAX}
              autoComplete="off"
              autoFocus
              aria-describedby={hintId}
              aria-invalid={last?.outcome.kind === "error" || undefined}
            />
            <Button type="submit">
              <ScanBarcode aria-hidden="true" />
              {t("submit")}
            </Button>
          </div>
          <p id={hintId} className="text-sm text-muted-foreground">
            {t("hint")}
          </p>
        </form>
        <div role="status" className="min-h-6">
          {last && <ScanMessage key={last.id} outcome={last.outcome} />}
        </div>
        {recordedCount > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-foreground">
              {t("recorded", { count: recordedCount })}
            </p>
            <ul aria-label={t("recentLabel")} className="flex flex-col gap-1">
              {recent.map((item) => (
                <li key={item.id} className="text-sm break-words text-muted-foreground">
                  <bdi>{item.accession_no}</bdi> <bdi>{item.book_title}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const OUTCOME_VARIANT = { new: "success", repeat: "warning", error: "destructive" } as const;

function ScanMessage({ outcome }: { outcome: ScanOutcome }) {
  const t = useTranslations("library.stockAudits.scan");
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm break-words text-foreground">
      <Badge variant={OUTCOME_VARIANT[outcome.kind]} appearance="light">
        {t(`outcomes.${outcome.kind}`)}
      </Badge>
      <bdi>{outcome.kind === "error" ? outcome.code : outcome.scan.accession_no}</bdi>
      <bdi>{outcome.kind === "error" ? outcome.message : outcome.scan.book_title}</bdi>
    </p>
  );
}
