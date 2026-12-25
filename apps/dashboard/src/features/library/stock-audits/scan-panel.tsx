"use client";

import { useId, useState } from "react";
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
import { ScanBarcode, X } from "lucide-react";

import type { StockAuditScanResult } from "@/services";
import { STOCK_AUDIT_CODE_MAX } from "@/services/modules/library/stock-audits/stock-audits-constant";
import type { CodeField } from "./use-code-field";
import type { ScanCopies, UnrecordedScan } from "./use-scan-copies";

export interface ScanPanelProps {
  scans: ScanCopies;
  codeField: CodeField;
}

/** The scan field of an open audit, for a barcode scanner that types a code and presses Enter.
 * The field keeps the focus and is never disabled, so the next book can be scanned at once. */
export function ScanPanel({ scans, codeField }: ScanPanelProps) {
  const t = useTranslations("library.stockAudits.scan");
  const inputId = useId();
  const hintId = useId();
  const [isFocused, setIsFocused] = useState(true);
  const { inputRef, focusField } = codeField;
  const { last, waitingCount, unrecorded, recordedCount, recent } = scans;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2.5 py-4">
        <CardTitle>{t("title")}</CardTitle>
        {/* Always one of the two: a line that came and went would move the page under a click. */}
        <Badge variant={isFocused ? "success" : "warning"} appearance="light">
          {t(isFocused ? "ready" : "notReady")}
        </Badge>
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
            if (code !== "") scans.scan(code);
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
              aria-invalid={last?.result === null || undefined}
              onFocus={() => {
                setIsFocused(true);
              }}
              onBlur={() => {
                setIsFocused(false);
              }}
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
          {last?.result && <ScanMessage key={last.id} result={last.result} />}
        </div>
        <p className="min-h-5 text-sm text-muted-foreground">
          {waitingCount > 0 && t("waiting", { count: waitingCount })}
        </p>
        {/* A log reads out each scan added, and stays silent when one is removed. */}
        <div role="log" aria-label={t("unrecorded.label")}>
          {unrecorded.length > 0 && (
            <UnrecordedScans
              scans={unrecorded}
              onDismiss={(id) => {
                scans.dismiss(id);
                focusField();
              }}
            />
          )}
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

function ScanMessage({ result }: { result: StockAuditScanResult }) {
  const t = useTranslations("library.stockAudits.scan.outcomes");
  const { scan, isRepeat } = result;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm break-words text-foreground">
      <Badge variant={isRepeat ? "warning" : "success"} appearance="light">
        {t(isRepeat ? "repeat" : "new")}
      </Badge>
      <bdi>{scan.accession_no}</bdi>
      <bdi>{scan.book_title}</bdi>
    </p>
  );
}

interface UnrecordedScansProps {
  scans: UnrecordedScan[];
  onDismiss: (id: number) => void;
}

function UnrecordedScans({ scans, onDismiss }: UnrecordedScansProps) {
  const t = useTranslations("library.stockAudits.scan.unrecorded");
  return (
    <div className="flex flex-col gap-2 rounded-md border border-destructive p-4">
      <p className="text-sm font-medium text-foreground">{t("label")}</p>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <ul className="flex flex-col gap-1">
        {scans.map(({ id, code, message }) => (
          <li key={id} className="flex items-center justify-between gap-2.5 text-sm">
            <span className="min-w-0 break-words text-foreground">
              <bdi className="font-medium">{code}</bdi> <bdi>{message}</bdi>
            </span>
            <Button
              type="button"
              variant="ghost"
              mode="icon"
              size="sm"
              aria-label={t("dismiss", { code })}
              onClick={() => {
                onDismiss(id);
              }}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
