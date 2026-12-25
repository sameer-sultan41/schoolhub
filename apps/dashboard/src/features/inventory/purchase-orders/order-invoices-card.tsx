"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@schoolhub/ui";
import { Plus } from "lucide-react";

import {
  EXPENSE_STATUS_BADGE,
  EXPENSE_STATUS_LABEL_KEY,
} from "@/features/fees/shared/expense-labels";
import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { PortalDownloadButton } from "@/features/portal/portal-download-button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { DEFAULT_LIST_PAGE_SIZE } from "@/lib/constants";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { downloadFile, formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type PurchaseOrderRecord } from "@/services";
import { PURCHASE_INVOICES_RESOURCE } from "@/services/modules/inventory/purchase-invoices/purchase-invoices-constant";
import { hasLiveExpense } from "@/services/modules/inventory/purchase-invoices/purchase-invoices-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { InvoiceFormDialog } from "./invoice-form-dialog";
import { SendInvoiceDialog } from "./send-invoice-dialog";

type OpenDialog = { kind: "create" } | { kind: "edit" | "send"; invoiceId: string } | null;

/** The order's supplier invoices and where finance stands on each; recording, correcting and
 * sending one needs `inventory.purchase-order.update`. */
export function OrderInvoicesCard({ order }: { order: PurchaseOrderRecord }) {
  const t = useTranslations("inventory.purchaseOrders.invoices");
  const tOrders = useTranslations("inventory.purchaseOrders");
  const tFees = useTranslations("fees");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const finance = useExpenseCategories();
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const canUpdate = hasPermission(user, "inventory.purchase-order.update");
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, purchaseOrderId: order.id };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, PURCHASE_INVOICES_RESOURCE, params),
    queryFn: () => Services.purchaseInvoices.fetchInvoicePage(params),
    placeholderData: keepPreviousData,
  });
  const onOpenChange = (open: boolean) => {
    // Only the opening it belongs to: a late answer must not close the dialog opened since.
    if (!open) setDialog((current) => (current === dialog ? null : current));
  };
  const target =
    dialog && dialog.kind !== "create"
      ? query.data?.items.find((invoice) => invoice.id === dialog.invoiceId)
      : undefined;

  return (
    <>
      {canUpdate && (
        <div className="flex justify-end">
          <Button
            variant="primary"
            onClick={() => {
              setDialog({ kind: "create" });
            }}
          >
            <Plus aria-hidden="true" />
            {tOrders("actions.recordInvoice")}
          </Button>
        </div>
      )}
      <ChildListCard
        title={t("title")}
        query={query}
        loadError={t("loadError")}
        empty={t("empty")}
        page={page}
        onPageChange={setPage}
      >
        {(items) => (
          <Table>
            <caption className="sr-only">{t("title")}</caption>
            <TableHeader>
              <TableRow>
                <TableHead>{t("number")}</TableHead>
                <TableHead>{t("date")}</TableHead>
                <TableHead>{t("amount")}</TableHead>
                <TableHead>{t("tax")}</TableHead>
                <TableHead>{t("finance")}</TableHead>
                <TableHead>{t("actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((invoice) => {
                const number = invoice.invoice_no;
                return (
                  <TableRow key={invoice.id}>
                    <TableCell className="font-medium">
                      <bdi>{number}</bdi>
                    </TableCell>
                    <TableCell>{formatDate(invoice.invoice_date, locale)}</TableCell>
                    <TableCell className="tabular-nums">
                      {formatMoney(locale, invoice.amount)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMoney(locale, invoice.tax_amount ?? "0")}
                    </TableCell>
                    <TableCell>
                      {invoice.expense_status ? (
                        <Badge
                          variant={enumBadge(
                            EXPENSE_STATUS_BADGE,
                            invoice.expense_status,
                            "secondary",
                          )}
                          appearance="light"
                        >
                          {enumLabel(tFees, EXPENSE_STATUS_LABEL_KEY, invoice.expense_status)}
                        </Badge>
                      ) : (
                        t("notSent")
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-start gap-2">
                        {invoice.file_id && (
                          <PortalDownloadButton
                            label={t("openBill", { number })}
                            failedMessage={t("billFailed")}
                            download={async () => {
                              downloadFile(
                                await Services.purchaseInvoices.fetchInvoiceFileUrl(invoice.id),
                              );
                            }}
                          />
                        )}
                        {canUpdate && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setDialog({ kind: "edit", invoiceId: invoice.id });
                            }}
                          >
                            {t("edit", { number })}
                          </Button>
                        )}
                        {canUpdate && !finance.isFinanceOff && !hasLiveExpense(invoice) && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setDialog({ kind: "send", invoiceId: invoice.id });
                            }}
                          >
                            {t("send", { number })}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </ChildListCard>
      {dialog?.kind === "create" && <InvoiceFormDialog order={order} onOpenChange={onOpenChange} />}
      {dialog?.kind === "edit" && target && (
        <InvoiceFormDialog
          key={target.id}
          order={order}
          record={target}
          onOpenChange={onOpenChange}
        />
      )}
      {dialog?.kind === "send" && target && (
        <SendInvoiceDialog key={target.id} invoice={target} onOpenChange={onOpenChange} />
      )}
    </>
  );
}
