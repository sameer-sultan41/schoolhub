"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { SectionToolbar } from "@/components/section-toolbar";
import { Paths } from "@/config/paths";
import { OrderFormDialog } from "./order-form-dialog";

/** Title and "New order" (`inventory.purchase-order.create`); a saved draft opens on its page. */
export function PurchaseOrdersToolbar() {
  const t = useTranslations("inventory.purchaseOrders");
  const router = useRouter();

  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.purchase-order.create"
      renderAddDialog={(onOpenChange) => (
        <OrderFormDialog
          onOpenChange={onOpenChange}
          onSaved={(order) => {
            router.push(Paths.INVENTORY_PURCHASE_ORDER(order.id));
          }}
        />
      )}
    />
  );
}

/** The approval queue's title: its orders are decided on their own pages. */
export function PurchaseApprovalsToolbar() {
  const t = useTranslations("inventory.purchaseOrders");
  return (
    <Toolbar>
      <ToolbarHeading title={t("approvalsTitle")} description={t("approvalsSummary")} />
    </Toolbar>
  );
}
