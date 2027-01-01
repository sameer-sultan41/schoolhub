"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import {
  ArrowLeftRight,
  Ban,
  BadgeCent,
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
import { OpeningCostDialog } from "./opening-cost-dialog";
import { StockItemFormDialog } from "./stock-item-form-dialog";
import { StockItemStatusDialog } from "./stock-item-status-dialog";
import { stockLedgerQuery } from "./stock-ledger-query";
import { StockMovementDialog } from "./stock-movement-dialog";
import { StockTransferDialog } from "./stock-transfer-dialog";

type DialogKind = "edit" | "status" | "openingCost" | "issue" | "return" | "transfer" | "adjust";

/** The item page's actions, each shown only to its key; stock leaves only while there is some. */
export function StockItemActions({ item }: { item: StockItemRecord }) {
  const t = useTranslations("inventory.stock");
  const tAdjustments = useTranslations("inventory.stockAdjustments");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();
  const [dialog, setDialog] = useState<DialogKind | null>(null);

  const canUpdate = hasPermission(user, "inventory.stock-item.update");
  const canViewLedger = hasPermission(user, "inventory.stock-movement.view");
  const { data: ledger } = useQuery({
    ...stockLedgerQuery(item.id, 1),
    enabled: canUpdate && canViewLedger,
  });
  // The opening movements come first, so the newest is one only while no other stock has moved.
  const canCorrectOpeningCost = canUpdate && ledger?.items[0]?.is_opening === true;
  // The API checks both keys of a pair on the item before it moves or adjusts its stock.
  const canMove = canViewLedger && hasPermission(user, "inventory.stock-movement.create");
  const canTakeOut = canMove && hasStock(item);
  const canAdjust =
    hasPermission(user, "inventory.stock-adjustment.view") &&
    hasPermission(user, "inventory.stock-movement.adjust");
  const isInactive = item.status === "inactive";

  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const open = (kind: DialogKind) => () => {
    setDialog(kind);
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
      {canCorrectOpeningCost && (
        <Button variant="outline" onClick={open("openingCost")}>
          <BadgeCent aria-hidden="true" />
          {t("openingCost.action")}
        </Button>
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
      {dialog === "edit" && <StockItemFormDialog record={item} onOpenChange={onOpenChange} />}
      {dialog === "status" && <StockItemStatusDialog item={item} onOpenChange={onOpenChange} />}
      {dialog === "openingCost" && <OpeningCostDialog item={item} onOpenChange={onOpenChange} />}
      {dialog === "issue" && (
        <StockMovementDialog type="issue_out" item={item} onOpenChange={onOpenChange} />
      )}
      {dialog === "return" && (
        <StockMovementDialog type="return_in" item={item} onOpenChange={onOpenChange} />
      )}
      {dialog === "adjust" && <AdjustStockDialog item={item} onOpenChange={onOpenChange} />}
      {dialog === "transfer" && <StockTransferDialog item={item} onOpenChange={onOpenChange} />}
    </>
  );
}
