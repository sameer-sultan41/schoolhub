"use client";

import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Form } from "@schoolhub/ui";

import { Services, type BookIssueRecord } from "@/services";
import { COPY_BARCODE_MAX } from "@/services/modules/library/copies/copies-constant";
import { findScannedCopy } from "./find-copy";
import { ScanError } from "./scan-error";
import { ScanField } from "./scan-field";
import { useScanForm } from "./use-scan-form";

export interface ReturnScanFormProps {
  onFound: (loan: BookIssueRecord) => void;
  focusOnMount: boolean;
}

/** The first step of a return: which loan does this copy belong to? */
export function ReturnScanForm({ onFound, focusOnMount }: ReturnScanFormProps) {
  const t = useTranslations("library");
  const form = useForm({ defaultValues: { code: "" } });

  const { onSubmit, attachBox, refusal, isPending } = useScanForm({
    form,
    field: "code",
    run: async ({ code }) => {
      const copy = await findScannedCopy(code, t("desk.noCopy"));
      const loan = await Services.bookIssues.fetchOpenLoan(copy.id);
      if (!loan) throw new ScanError(t("desk.return.notOnLoan"));
      return loan;
    },
    onDone: onFound,
    focusOnMount,
  });

  return (
    <Form {...form}>
      <form noValidate onSubmit={onSubmit}>
        <ScanField
          form={form}
          name="code"
          label={t("desk.copyCode")}
          maxLength={COPY_BARCODE_MAX}
          submitLabel={t("desk.return.findLoan")}
          submittingLabel={t("desk.lookingUp")}
          isPending={isPending}
          attachBox={attachBox}
          refusal={refusal}
        />
      </form>
    </Form>
  );
}
