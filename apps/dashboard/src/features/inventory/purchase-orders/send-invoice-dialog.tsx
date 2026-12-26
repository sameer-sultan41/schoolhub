"use client";

import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { formatMoney } from "@/lib/format-decimal";
import { Services, type PurchaseInvoiceRecord } from "@/services";
import { invoiceTotal } from "@/services/modules/inventory/purchase-invoices/purchase-invoices-helper";
import { useInvalidateInvoices } from "./use-invalidate-invoices";

export interface SendInvoiceDialogProps {
  invoice: PurchaseInvoiceRecord;
  onOpenChange: (open: boolean) => void;
}

/** Records the expense of an invoice finance has no live one for. */
export function SendInvoiceDialog({ invoice, onOpenChange }: SendInvoiceDialogProps) {
  const t = useTranslations("inventory.purchaseOrders.invoices.sendDialog");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidateInvoices = useInvalidateInvoices();
  const number = invoice.invoice_no;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.purchaseInvoices.sendInvoiceToFinance(invoice.id),
    onSuccess: () => {
      invalidateInvoices();
      toast.success(t("done", { number }));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: invalidateInvoices,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("title", { number })}
      description={t("intro", { total: formatMoney(locale, invoiceTotal(invoice)) })}
      confirmLabel={t("submit")}
      onConfirm={confirm}
      isPending={isPending}
      error={error ?? undefined}
    />
  );
}
