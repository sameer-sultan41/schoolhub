"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormStudentField } from "@/components/form-student-field";
import { FormTextField } from "@/components/form-text-field";
import { BillSessionField } from "@/features/fees/shared/bill-session-field";
import { useFeeHeadOptions } from "@/features/fees/shared/use-fee-options";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { rekeyLineErrors, resolveErrorMessage } from "@/lib/error-message";
import { Services } from "@/services";
import {
  FEE_INVOICES_QUERY_MODULE,
  ONE_OFF_INVOICE_ERROR_FIELDS,
  ONE_OFF_INVOICE_LINE_FIELDS,
  ONE_OFF_INVOICE_TITLE_MAX,
} from "@/services/modules/fee-invoices/fee-invoices-constant";
import {
  blankOneOffInvoiceLine,
  buildCreateFeeInvoiceInput,
  defaultOneOffInvoiceFormValues,
} from "@/services/modules/fee-invoices/fee-invoices-helper";
import {
  createOneOffInvoiceFormSchema,
  type OneOffInvoiceFormValues,
} from "@/services/modules/fee-invoices/fee-invoices.schema";
import { FINANCE_REPORTS_QUERY_MODULE } from "@/services/modules/finance-reports/finance-reports-constant";
import { InvoiceLinesFields } from "./invoice-lines-fields";

/**
 * Bills one student for something outside the fee structures. The server issues it at once, so one
 * `Idempotency-Key` is kept until it accepts or the form changes. Mounted only while open.
 */
export function CreateInvoiceDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("fees.invoices.create");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidateInvoices = useInvalidateModule(FEE_INVOICES_QUERY_MODULE);
  const invalidateReports = useInvalidateModule(FINANCE_REPORTS_QUERY_MODULE);

  const headsQuery = useFeeHeadOptions();
  // The server refuses the rest: an inactive head, and a fine, which has its own record.
  const heads = useMemo(
    () => headsQuery.data?.filter((head) => head.is_active && head.category !== "fine"),
    [headsQuery.data],
  );
  const headsProblem = headsQuery.isError
    ? resolveErrorMessage(headsQuery.error, tErrors, t("headsError"))
    : heads?.length === 0
      ? t("noHeads")
      : null;

  const schema = useMemo(
    () =>
      createOneOffInvoiceFormSchema({
        required: tCommon("requiredField"),
        invalidAmount: t("invalidAmount"),
      }),
    [t, tCommon],
  );
  const form = useForm<OneOffInvoiceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultOneOffInvoiceFormValues(),
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const idempotencyKey = useIdempotencyKey(form);

  function refresh() {
    invalidateInvoices();
    invalidateReports();
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    networkMode: "always",
    mutationFn: async (values: OneOffInvoiceFormValues) => {
      try {
        return await Services.feeInvoices.createFeeInvoice(
          buildCreateFeeInvoiceInput(values),
          idempotencyKey.current(),
        );
      } catch (error) {
        throw rekeyLineErrors(error, ONE_OFF_INVOICE_LINE_FIELDS);
      }
    },
    knownFields: () => [
      ...ONE_OFF_INVOICE_ERROR_FIELDS,
      ...fields.flatMap((_, index) =>
        ONE_OFF_INVOICE_LINE_FIELDS.map((name) => `lines.${index}.${name}`),
      ),
    ],
    onSuccess: (invoice) => {
      idempotencyKey.clear();
      refresh();
      toast.success(t("done", { number: invoice.invoice_no }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The answer may be what was lost: the list then shows whether the invoice exists.
    onError: refresh,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError ?? headsProblem}
      submitDisabled={heads === undefined || headsProblem !== null}
      holdOpenWhilePending
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
    >
      <FormStudentField form={form} name="student" label={t("student")} />
      <BillSessionField form={form} name="academic_session" />
      <FormTextField
        form={form}
        name="title"
        label={t("titleField")}
        description={t("titleHint")}
        maxLength={ONE_OFF_INVOICE_TITLE_MAX}
        dir="auto"
      />
      <FormTextField form={form} name="due_date" type="date" label={t("dueDate")} />
      {heads !== undefined && heads.length > 0 && (
        <InvoiceLinesFields
          form={form}
          fields={fields}
          heads={heads.map((head) => ({ id: head.id, name: `${head.code} ${head.name}` }))}
          onAdd={() => {
            idempotencyKey.clear();
            append(blankOneOffInvoiceLine());
          }}
          onRemove={(index) => {
            idempotencyKey.clear();
            remove(index);
          }}
        />
      )}
    </FormDialogLayout>
  );
}
