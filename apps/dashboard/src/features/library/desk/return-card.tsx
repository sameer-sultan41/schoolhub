"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardHeading, CardTitle } from "@schoolhub/ui";

import type { BookIssueRecord } from "@/services";
import { DeskResult } from "./desk-result";
import { ReturnLoanForm } from "./return-loan-form";
import { ReturnScanForm } from "./return-scan-form";

/** Return: scan the copy, choose its condition, confirm. The box takes the focus as the page opens
 * only when there is no issue box to take it. */
export function ReturnCard({ focusOnLoad }: { focusOnLoad: boolean }) {
  const t = useTranslations("library");
  const [loan, setLoan] = useState<BookIssueRecord | null>(null);
  const [lastReturned, setLastReturned] = useState<BookIssueRecord | null>(null);
  const [hasScanned, setHasScanned] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardHeading>
          <CardTitle>{t("desk.return.title")}</CardTitle>
        </CardHeading>
      </CardHeader>
      <CardContent className="space-y-4">
        {loan === null ? (
          <ReturnScanForm
            focusOnMount={focusOnLoad || hasScanned}
            onFound={(found) => {
              setHasScanned(true);
              setLastReturned(null);
              setLoan(found);
            }}
          />
        ) : (
          <ReturnLoanForm
            loan={loan}
            onReturned={(returned) => {
              setLastReturned(returned);
              setLoan(null);
            }}
            onCancel={() => {
              setLoan(null);
            }}
          />
        )}
        <DeskResult title={lastReturned?.book_title}>
          {lastReturned && t("desk.return.done", { number: lastReturned.accession_no })}
        </DeskResult>
      </CardContent>
    </Card>
  );
}
