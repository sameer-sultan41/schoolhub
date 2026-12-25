"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { PurchaseOrderRecord } from "@/services";
import {
  canDecideOrder,
  isOrderActionAllowed,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";

interface Notice {
  variant: "warning" | "info";
  text: string;
  /** What the person who decided wrote. */
  detail?: string;
}

/** Why the order stands where it does: a rejection, an end, or a decision somebody else owes. */
export function OrderNotices({ order }: { order: PurchaseOrderRecord }) {
  const t = useTranslations("inventory.purchaseOrders.page");
  const { data: user } = useCurrentUser();

  function notice(): Notice | null {
    if (order.status === "draft" && order.decision_note) {
      return {
        variant: "warning",
        text: t("rejected"),
        detail: t("rejectionNote", { note: order.decision_note }),
      };
    }
    if (order.status === "canceled") {
      return {
        variant: "info",
        text: t("canceled"),
        detail: t("reasonGiven", { reason: order.cancel_reason }),
      };
    }
    if (order.status === "closed_short") {
      return {
        variant: "info",
        text: t("closedShort"),
        detail: t("reasonGiven", { reason: order.closed_short_reason }),
      };
    }
    const waitsForAnother =
      isOrderActionAllowed("decide", order.status) &&
      hasPermission(user, "inventory.purchase-order.approve") &&
      !canDecideOrder(order, user);
    if (waitsForAnother) return { variant: "info", text: t("ownOrder") };
    if (order.auto_approved) return { variant: "info", text: t("autoApproved") };
    return null;
  }

  const shown = notice();
  if (!shown) return null;
  return (
    <Alert variant={shown.variant} appearance="light">
      <AlertDescription>
        <p>{shown.text}</p>
        {shown.detail && <p className="whitespace-pre-line">{shown.detail}</p>}
      </AlertDescription>
    </Alert>
  );
}
