"use client";

import { Badge, EmptyState } from "@schoolhub/ui";
import { BookOpen } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { BookIssueRecord } from "@/services";
import { LOAN_STATUS_BADGE, LOAN_STATUS_LABEL_KEY } from "./library-labels";
import { LibraryQuery } from "./library-query";
import { LibrarySection } from "./library-section";
import { useChildLoans, type LoanListKind } from "./use-child-library";

/** One child's books on loan, or their past loans. */
export function LoanList({ studentId, kind }: { studentId: string; kind: LoanListKind }) {
  const t = useTranslations("portal.library");
  const query = useChildLoans(studentId, kind);

  return (
    <LibrarySection title={t(`loans.${kind}.title`)}>
      <LibraryQuery
        query={query}
        loadError={t("loans.loadError")}
        isEmpty={(loans) => loans.length === 0}
        empty={
          <EmptyState
            icon={BookOpen}
            title={t(`loans.${kind}.emptyTitle`)}
            description={t(`loans.${kind}.emptyDescription`)}
          />
        }
      >
        {(loans) => (
          <ul className="divide-y divide-border">
            {loans.map((loan) => (
              <LoanRow key={loan.id} loan={loan} />
            ))}
          </ul>
        )}
      </LibraryQuery>
    </LibrarySection>
  );
}

function LoanRow({ loan }: { loan: BookIssueRecord }) {
  const t = useTranslations("portal.library");
  const locale = useLocale();
  const dates = [t("loans.issuedOn", { date: formatDate(loan.issued_on, locale) })];
  if (loan.returned_on === null) {
    dates.push(t("loans.dueOn", { date: formatDate(loan.due_on, locale) }));
  } else {
    dates.push(t("loans.returnedOn", { date: formatDate(loan.returned_on, locale) }));
  }

  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0 space-y-1">
        <p dir="auto" className="font-medium break-words text-foreground">
          {loan.book_title}
        </p>
        <p className="text-xs text-muted-foreground">{dates.join(" · ")}</p>
      </div>
      <Badge
        variant={enumBadge(LOAN_STATUS_BADGE, loan.status, "secondary")}
        appearance="light"
        size="sm"
        className="shrink-0"
      >
        {enumLabel(t, LOAN_STATUS_LABEL_KEY, loan.status)}
      </Badge>
    </li>
  );
}
