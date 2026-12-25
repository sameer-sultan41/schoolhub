"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardHeading, CardTitle } from "@schoolhub/ui";

import {
  LOAN_STATUS_LABEL_KEY,
  LOAN_STATUS_VARIANT,
} from "@/features/library/shared/circulation-labels";
import { EnumBadge } from "@/features/library/shared/enum-badge";
import { NameWithNumber } from "@/features/library/shared/name-with-number";
import { formatDate } from "@/lib/helpers";
import type { BookIssueRecord } from "@/services";
import { DeskFound } from "./desk-found";
import { DeskResult } from "./desk-result";
import { ReturnLoanForm } from "./return-loan-form";
import { ReturnScanForm } from "./return-scan-form";

export interface ReturnCardProps {
  /** The box takes the focus as the page opens: only when there is no issue box to take it. */
  focusOnLoad: boolean;
  /** Called once a return was sent, whatever came back. */
  onSent: () => void;
}

/** Return: scan the copy, choose its condition, confirm. */
export function ReturnCard({ focusOnLoad, onSent }: ReturnCardProps) {
  const t = useTranslations("library");
  const locale = useLocale();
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
        <div>
          <DeskFound>
            {loan && (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <NameWithNumber name={loan.book_title} number={loan.accession_no} />
                  <EnumBadge
                    value={loan.status}
                    labels={LOAN_STATUS_LABEL_KEY}
                    variants={LOAN_STATUS_VARIANT}
                  />
                </div>
                <div>
                  <NameWithNumber name={loan.member_name} number={loan.member_no} />
                  <p className="text-muted-foreground">
                    {t("desk.return.due", { due: formatDate(loan.due_on, locale) })}
                  </p>
                </div>
              </>
            )}
          </DeskFound>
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
              onSent={onSent}
              onReturned={(returned) => {
                setLastReturned(returned);
                setLoan(null);
              }}
              onCancel={() => {
                setLoan(null);
              }}
            />
          )}
        </div>
        <DeskResult title={lastReturned?.book_title}>
          {lastReturned && t("desk.return.done", { number: lastReturned.accession_no })}
        </DeskResult>
      </CardContent>
    </Card>
  );
}
