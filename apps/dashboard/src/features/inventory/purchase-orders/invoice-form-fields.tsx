"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import {
  Alert,
  AlertDescription,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { AttachmentUploader, type UploadedAttachment } from "@/components/attachment-uploader";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { EXPENSE_METHOD_LABEL_KEY } from "@/features/fees/shared/expense-labels";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import type { PurchaseInvoiceRecord } from "@/services";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import { PURCHASE_INVOICE_PURPOSE } from "@/services/modules/files/files-constant";
import {
  NO_PAYMENT_METHOD_OPTION,
  PURCHASE_INVOICE_NO_MAX,
  VARIANCE_NOTE_MAX,
} from "@/services/modules/inventory/purchase-invoices/purchase-invoices-constant";
import {
  isOverReceived,
  type BilledSoFar,
} from "@/services/modules/inventory/purchase-invoices/purchase-invoices-helper";
import type { PurchaseInvoiceFormValues } from "@/services/modules/inventory/purchase-invoices/purchase-invoices.schema";
import { FinanceCategoryField } from "./finance-category-field";

export interface InvoiceFormFieldsProps {
  form: UseFormReturn<PurchaseInvoiceFormValues>;
  record?: PurchaseInvoiceRecord;
  /** Finance holds a live expense, so nothing can change. */
  isLocked: boolean;
  /** Neither the order nor the settings names one, so finance needs the invoice's own. */
  isCategoryMissing: boolean;
  /** The server refused the invoice for want of a note. */
  isNoteAsked: boolean;
  billed: BilledSoFar | undefined;
  onUploadingChange: (uploading: boolean) => void;
}

/** The invoice form's fields; the note appears once the bills pass what was received. */
export function InvoiceFormFields({
  form,
  record,
  isLocked,
  isCategoryMissing,
  isNoteAsked,
  billed,
  onUploadingChange,
}: InvoiceFormFieldsProps) {
  const t = useTranslations("inventory.purchaseOrders.invoices.form");
  const tCategory = useTranslations("inventory.purchaseOrders.category");
  const tFees = useTranslations("fees");
  const locale = useLocale();
  const [uploaded, setUploaded] = useState<UploadedAttachment | null>(null);
  const [amount, note] = useWatch({ control: form.control, name: ["amount", "variance_note"] });

  const isOver = isOverReceived(amount, billed);
  const isNoteShown = note !== "" || (!isLocked && (isNoteAsked || isOver));
  const hasEnded = record !== undefined && !isLocked && record.expense_status !== null;

  return (
    <>
      {(isLocked || hasEnded) && (
        <Alert variant={isLocked ? "info" : "warning"} appearance="light">
          <AlertDescription>{t(isLocked ? "locked" : "ended")}</AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="invoice_no"
          label={t("invoiceNo")}
          maxLength={PURCHASE_INVOICE_NO_MAX}
          disabled={isLocked}
        />
        <FormTextField
          form={form}
          name="invoice_date"
          type="date"
          label={t("invoiceDate")}
          disabled={isLocked}
        />
        <FormTextField
          form={form}
          name="amount"
          label={t("amount")}
          description={t("amountHint")}
          inputMode="decimal"
          disabled={isLocked}
        />
        <FormTextField
          form={form}
          name="tax_amount"
          label={t("taxAmount")}
          inputMode="decimal"
          disabled={isLocked}
        />
      </div>
      <FormSelectField
        form={form}
        name="payment_method"
        label={t("method")}
        placeholder={t("noMethod")}
        options={EXPENSE_PAYMENT_METHODS.map((method) => ({
          id: method,
          name: enumLabel(tFees, EXPENSE_METHOD_LABEL_KEY, method),
        }))}
        emptyOption={{ value: NO_PAYMENT_METHOD_OPTION, label: t("noMethod") }}
        disabled={isLocked}
      />
      <FinanceCategoryField
        form={form}
        name="expense_category_id"
        savedId={record?.expense_category_id ?? null}
        hint={tCategory(isCategoryMissing ? "requiredHint" : "invoiceHint")}
        disabled={isLocked}
      />
      <FormField
        control={form.control}
        name="file_id"
        render={({ field }) => (
          <FormItem>
            <FormControl>
              <AttachmentUploader
                purpose={PURCHASE_INVOICE_PURPOSE}
                label={t("bill")}
                value={
                  field.value === ""
                    ? []
                    : [
                        {
                          id: field.value,
                          name: uploaded?.id === field.value ? uploaded.name : t("currentBill"),
                        },
                      ]
                }
                onChange={([file]) => {
                  setUploaded(file ?? null);
                  field.onChange(file?.id ?? "");
                }}
                onUploadingChange={onUploadingChange}
                disabled={isLocked}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {isNoteShown && (
        <FormField
          control={form.control}
          name="variance_note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("varianceNote")}</FormLabel>
              <FormControl>
                <Textarea rows={3} maxLength={VARIANCE_NOTE_MAX} {...field} disabled={isLocked} />
              </FormControl>
              {!isLocked && isOver && billed && (
                <FormDescription>
                  {t("varianceHint", { received: formatMoney(locale, billed.received) })}
                </FormDescription>
              )}
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </>
  );
}
