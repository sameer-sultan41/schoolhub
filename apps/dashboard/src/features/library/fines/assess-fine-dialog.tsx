"use client";

import { useTranslations } from "next-intl";

import { Services, type BookIssueRecord } from "@/services";
import { chargeableFineType } from "@/services/modules/library/issues/book-issues-helper";
import { FineAmountDialog } from "./fine-amount-dialog";

export interface AssessFineDialogProps {
  loan: BookIssueRecord;
  onOpenChange: (open: boolean) => void;
}

/** Charges a student for a damaged or lost copy; which of the two follows from the loan. */
export function AssessFineDialog({ loan, onOpenChange }: AssessFineDialogProps) {
  const t = useTranslations("library");
  const fineType = chargeableFineType(loan);
  if (!fineType) return null;

  return (
    <FineAmountDialog
      title={t("fines.assess.title", { title: loan.book_title })}
      description={t(fineType === "damage" ? "fines.assess.damage" : "fines.assess.lost", {
        name: loan.member_name,
      })}
      amount=""
      submitLabel={t("fines.assess.submit")}
      save={(amount) =>
        Services.libraryFines.assessFine({ book_issue_id: loan.id, fine_type: fineType, amount })
      }
      onOpenChange={onOpenChange}
    />
  );
}
