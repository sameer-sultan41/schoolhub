"use client";

import { useTranslations } from "next-intl";

import { Services, type BookIssueRecord } from "@/services";
import { FineAmountDialog } from "./fine-amount-dialog";

export interface AssessFineDialogProps {
  loan: BookIssueRecord;
  onOpenChange: (open: boolean) => void;
}

/** Charges a student for damage found after the copy was returned. */
export function AssessFineDialog({ loan, onOpenChange }: AssessFineDialogProps) {
  const t = useTranslations("library");

  return (
    <FineAmountDialog
      title={t("fines.assess.title", { title: loan.book_title })}
      description={t("fines.assess.damage", { name: loan.member_name })}
      amount=""
      submitLabel={t("fines.assess.submit")}
      save={(amount) =>
        Services.libraryFines.assessFine({ book_issue_id: loan.id, fine_type: "damage", amount })
      }
      onOpenChange={onOpenChange}
    />
  );
}
