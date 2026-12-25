"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import {
  ArrowLeftRight,
  Ban,
  PackageMinus,
  PackagePlus,
  Pencil,
  RotateCcw,
  Scale,
} from "lucide-react";

import { AdjustStockDialog } from "@/features/inventory/stock-adjustments/adjust-stock-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { StockItemRecord } from "@/services";
import { hasStock } from "@/services/modules/inventory/stock-items/stock-items-helper";
import { StockItemFormDialog } from "./stock-item-form-dialog";
import { StockItemStatusDialog } from "./stock-item-status-dialog";
import { StockMovementDialog } from "./stock-movement-dialog";
import { StockTransferDialog } from "./stock-transfer-dialog";

type DialogKind = "edit" | "status" | "issue" | "return" | "transfer" | "adjust";

/** The item page's actions, each shown only to its key; stock leaves only while there is some. */
export function StockItemActions({ item }: { item: StockItemRecord }) {
  const t = useTranslations("inventory.stock");
  const tAdjustments = useTranslations("inventory.stockAdjustments");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();
  // A new object per opening: an answer that arrives after its dialog was closed must not close the
  // one opened since.
  const [dialog, setDialog] = useState<{ kind: DialogKind } | null>(null);

  const canUpdate = hasPermission(user, "inventory.stock-item.update");
  // The API checks both keys on the item before it moves its stock.
  const canMove =
    hasPermission(user, "inventory.stock-movement.view") &&
    hasPermission(user, "inventory.stock-movement.create");
  const canTakeOut = canMove && hasStock(item);
  const canAdjust = hasPermission(user, "inventory.stock-movement.adjust");
  const isInactive = item.status === "inactive";

  const onOpenChange = (open: boolean) => {
    if (!open) setDialog((current) => (current === dialog ? null : current));
  };
  const open = (kind: DialogKind) => () => {
    setDialog({ kind });
  };

  return (
    <>
      {canUpdate && (
        <>
          <Button variant="outline" onClick={open("edit")}>
            <Pencil aria-hidden="true" />
            {tCommon("edit")}
          </Button>
          <Button variant="outline" onClick={open("status")}>
            {isInactive ? <RotateCcw aria-hidden="true" /> : <Ban aria-hidden="true" />}
            {t(isInactive ? "actions.reactivate" : "actions.deactivate")}
          </Button>
        </>
      )}
      {canAdjust && (
        <Button variant="outline" onClick={open("adjust")}>
          <Scale aria-hidden="true" />
          {tAdjustments("actions.create")}
        </Button>
      )}
      {canTakeOut && (
        <Button variant="outline" onClick={open("transfer")}>
          <ArrowLeftRight aria-hidden="true" />
          {t("actions.transfer")}
        </Button>
      )}
      {canMove && (
        <Button variant="outline" onClick={open("return")}>
          <PackagePlus aria-hidden="true" />
          {t("actions.return")}
        </Button>
      )}
      {canTakeOut && (
        <Button variant="primary" onClick={open("issue")}>
          <PackageMinus aria-hidden="true" />
          {t("actions.issue")}
        </Button>
      )}
      {dialog?.kind === "edit" && <StockItemFormDialog record={item} onOpenChange={onOpenChange} />}
      {dialog?.kind === "status" && (
        <StockItemStatusDialog item={item} onOpenChange={onOpenChange} />
      )}
      {dialog?.kind === "issue" && (
        <StockMovementDialog type="issue_out" item={item} onOpenChange={onOpenChange} />
      )}
      {dialog?.kind === "return" && (
        <StockMovementDialog type="return_in" item={item} onOpenChange={onOpenChange} />
      )}
      {dialog?.kind === "adjust" && <AdjustStockDialog item={item} onOpenChange={onOpenChange} />}
      {dialog?.kind === "transfer" && (
        <StockTransferDialog item={item} onOpenChange={onOpenChange} />
      )}
    </>
  );
}
