"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormStudentField } from "@/components/form-student-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatMonth } from "@/lib/helpers";
import { Services, type StudentChargeRecord } from "@/services";
import { FEE_INVOICES_QUERY_MODULE } from "@/services/modules/fee-invoices/fee-invoices-constant";
import {
  BILL_CHARGES_ERROR_FIELDS,
  STUDENT_CHARGES_QUERY_MODULE,
} from "@/services/modules/student-charges/student-charges-constant";
import {
  buildBillChargesInput,
  defaultBillChargesFormValues,
} from "@/services/modules/student-charges/student-charges-helper";
import {
  createBillChargesSchema,
  type BillChargesFormValues,
} from "@/services/modules/student-charges/student-charges.schema";
import { BillSessionField } from "@/features/fees/shared/bill-session-field";
import { useInvalidateTransport } from "./use-invalidate-transport";

export interface BillChargesDialogProps {
  /** The charge whose student and session to bill; `null` to pick them. */
  charge: StudentChargeRecord | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Bills one student's charges now instead of at the next run. The invoice takes the chosen
 * month's charges, not one row, plus earlier invoiced months that missed a charge. An earlier month
 * never invoiced needs its own Bill now. The `Idempotency-Key` is kept until the server accepts or
 * the form changes, so a second click or a retry issues no second invoice. Mounted only while open.
 */
export function BillChargesDialog({ charge, onOpenChange }: BillChargesDialogProps) {
  const t = useTranslations("fees.charges.bill");
  const tFees = useTranslations("fees");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidateCharges = useInvalidateModule(STUDENT_CHARGES_QUERY_MODULE);
  const invalidateInvoices = useInvalidateModule(FEE_INVOICES_QUERY_MODULE);
  const invalidateTransport = useInvalidateTransport();

  function refresh() {
    invalidateCharges();
    invalidateInvoices();
    invalidateTransport();
  }

  const schema = useMemo(
    () =>
      createBillChargesSchema({
        required: tCommon("requiredField"),
        monthInvalid: t("monthInvalid"),
      }),
    [t, tCommon],
  );
  const form = useForm<BillChargesFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultBillChargesFormValues(charge ?? undefined),
  });
  const idempotencyKey = useIdempotencyKey(form);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: BillChargesFormValues) =>
      Services.studentCharges.invoiceStudentCharges(
        values.student,
        buildBillChargesInput(values),
        idempotencyKey.current(),
      ),
    // Without a picker there is no input to show a refusal of the session under.
    knownFields: charge ? ["through"] : BILL_CHARGES_ERROR_FIELDS,
    onSuccess: (invoice, { through }) => {
      idempotencyKey.clear();
      refresh();
      if (invoice) toast.success(t("done", { number: invoice.invoice_no }));
      else toast.warning(t("nothingOwed", { month: formatMonth(through, locale) }));
      onOpenChange(false);
    },
    onError: refresh,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={charge ? t("titleFor", { name: charge.student_name }) : t("title")}
      description={t("intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
    >
      {!charge && (
        <>
          <FormStudentField form={form} name="student" label={tFees("charges.columns.student")} />
          <BillSessionField form={form} name="academic_session" />
        </>
      )}
      <FormTextField
        form={form}
        name="through"
        type="month"
        label={t("through")}
        description={t("throughHint")}
      />
    </FormDialogLayout>
  );
}
