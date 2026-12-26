"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useSchoolToday } from "@/hooks/use-school-today";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import {
  ApiError,
  Services,
  type PurchaseInvoiceRecord,
  type PurchaseOrderRecord,
} from "@/services";
import {
  INVENTORY_SETTINGS_ID,
  INVENTORY_SETTINGS_RESOURCE,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import { PURCHASE_INVOICE_ERROR_FIELDS } from "@/services/modules/inventory/purchase-invoices/purchase-invoices-constant";
import {
  billedWithout,
  buildInvoiceInput,
  buildInvoiceUpdateInput,
  defaultInvoiceFormValues,
  hasLiveExpense,
  invoiceToFormValues,
} from "@/services/modules/inventory/purchase-invoices/purchase-invoices-helper";
import {
  createPurchaseInvoiceFormSchema,
  type PurchaseInvoiceFormValues,
} from "@/services/modules/inventory/purchase-invoices/purchase-invoices.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { InvoiceFormFields } from "./invoice-form-fields";
import { useCreateInvoice } from "./use-create-invoice";
import { useInvalidateInvoices } from "./use-invalidate-invoices";
import { useOrderMatch } from "./use-order-match";

/** Whether nothing but the invoice itself can name the finance category: finance is on, and
 * neither the order nor the settings has one. Unknown reads as no, and the server decides. */
function useIsCategoryMissing(order: PurchaseOrderRecord): boolean {
  const { data: user } = useCurrentUser();
  const { query: categories } = useExpenseCategories();
  const { data: settings } = useQuery({
    queryKey: queryKeys.detail(
      INVENTORY_QUERY_MODULE,
      INVENTORY_SETTINGS_RESOURCE,
      INVENTORY_SETTINGS_ID,
    ),
    queryFn: () => Services.inventorySettings.fetchSettings(),
    enabled: hasPermission(user, "inventory.setting.view"),
  });
  return (
    categories.data !== undefined &&
    !order.expense_category_id &&
    settings !== undefined &&
    !settings.default_expense_category_id
  );
}

export interface InvoiceFormDialogProps {
  order: PurchaseOrderRecord;
  /** The live invoice to correct; omitted to record one. */
  record?: PurchaseInvoiceRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Records a supplier's bill against the order, or corrects one. While finance holds a live
 * expense for it nothing can change; a correction is sent to finance as its own step.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function InvoiceFormDialog({ order, record, onOpenChange }: InvoiceFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const today = useSchoolToday();
  const match = useOrderMatch(order.id);
  const finance = useExpenseCategories();
  const invalidateInvoices = useInvalidateInvoices();
  const [isUploading, setIsUploading] = useState(false);
  /** The server asked for the note although the figures shown here did not. */
  const [isNoteAsked, setIsNoteAsked] = useState(false);
  const { create, hasLostAnswer } = useCreateInvoice(order.id);
  const isLocked = record !== undefined && hasLiveExpense(record);
  const isCategoryMissing = useIsCategoryMissing(order) && !isLocked;
  // A correction sends nothing to finance, so the API takes it without one.
  const isCategoryRequired = isCategoryMissing && !record;
  // After a lost answer the match may count this very invoice, so the server alone asks for the note.
  const billed = useMemo(
    () => (hasLostAnswer ? undefined : billedWithout(match.data, record)),
    [hasLostAnswer, match.data, record],
  );

  const schema = useMemo(
    () =>
      createPurchaseInvoiceFormSchema(
        {
          required: tCommon("requiredField"),
          tooLong: t("form.tooLong"),
          dateInvalid: t("form.dateInvalid"),
          future: t("form.future"),
          netInvalid: t("purchaseOrders.invoices.form.netInvalid"),
          amountInvalid: t("form.amountInvalid"),
          noteRequired: t("purchaseOrders.invoices.form.noteRequired"),
        },
        { today, isCategoryRequired, billed, stored: record },
      ),
    [t, tCommon, today, isCategoryRequired, billed, record],
  );
  const form = useForm<PurchaseInvoiceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? invoiceToFormValues(record) : defaultInvoiceFormValues(),
  });
  useFreshForm({ form, record, toValues: invoiceToFormValues });
  const { isDirty, defaultValues, submitCount } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: PurchaseInvoiceFormValues) => {
      if (!record) return create(buildInvoiceInput(order.id, values));
      const saved = await Services.purchaseInvoices.updateInvoice(
        record.id,
        // Against what the form started from, so another user's edit since is not undone.
        buildInvoiceUpdateInput(
          values,
          { ...invoiceToFormValues(record), ...defaultValues },
          isNoteAsked,
        ),
      );
      return { saved, isFound: false };
    },
    knownFields: () => [
      ...PURCHASE_INVOICE_ERROR_FIELDS,
      // Shown below once it is refused.
      "variance_note",
      // The category has no input for a viewer who cannot read finance's list.
      ...(finance.query.data ? ["expense_category_id"] : []),
    ],
    onSuccess: ({ saved, isFound }) => {
      invalidateInvoices();
      if (isFound) {
        toast.warning(t("purchaseOrders.invoices.found", { number: saved.invoice_no }));
        return;
      }
      const isSent = !record && saved.expense_status !== null;
      toast.success(
        t(isSent ? "purchaseOrders.invoices.savedAndSent" : "purchaseOrders.invoices.saved", {
          number: saved.invoice_no,
        }),
      );
    },
    close: () => {
      onOpenChange(false);
    },
    onError: (error) => {
      if (error instanceof ApiError && "variance_note" in error.fieldErrors()) {
        setIsNoteAsked(true);
      }
      invalidateInvoices();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  function handleOpenChange(open: boolean) {
    // A save may still be out, or its answer lost: the list behind shows whether it was recorded.
    if (!open && submitCount > 0) invalidateInvoices();
    onOpenChange(open);
  }

  return (
    <FormDialogLayout
      open
      onOpenChange={handleOpenChange}
      title={
        record
          ? t("purchaseOrders.invoices.form.editTitle", { number: record.invoice_no })
          : t("purchaseOrders.invoices.form.createTitle", { number: order.po_no })
      }
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isUploading || (record !== undefined && !isDirty)}
    >
      {hasLostAnswer && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("purchaseOrders.invoices.form.outcomeUnknown")}</AlertDescription>
        </Alert>
      )}
      <InvoiceFormFields
        form={form}
        record={record}
        isLocked={isLocked}
        isCategoryMissing={isCategoryMissing}
        isNoteAsked={isNoteAsked}
        billed={billed}
        onUploadingChange={setIsUploading}
      />
    </FormDialogLayout>
  );
}
