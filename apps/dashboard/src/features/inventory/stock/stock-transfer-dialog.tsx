"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useLedgerSubmit } from "@/features/inventory/shared/use-ledger-submit";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { Services, type StockItemRecord } from "@/services";
import { STOCK_TRANSFER_ERROR_FIELDS } from "@/services/modules/inventory/stock-movements/stock-movements-constant";
import {
  buildStockTransferInput,
  defaultStockTransferFormValues,
} from "@/services/modules/inventory/stock-movements/stock-movements-helper";
import {
  createStockTransferFormSchema,
  type StockTransferFormValues,
} from "@/services/modules/inventory/stock-movements/stock-movements.schema";
import { StockMoveLayout } from "./stock-move-layout";
import { StockTransferFields } from "./stock-transfer-fields";
import { useTransferTargets } from "./use-transfer-targets";

export interface StockTransferDialogProps {
  /** The live item: its balance limits the transfer. */
  item: StockItemRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Moves stock to the item with the same SKU and unit on another campus, or says why there is none.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form
 * and a new attempt.
 */
export function StockTransferDialog({ item, onOpenChange }: StockTransferDialogProps) {
  const t = useTranslations("inventory");
  const quantity = useQuantity();
  const targets = useTransferTargets(item);
  const [isUnknown, setIsUnknown] = useState(false);
  // An unanswered attempt was within the balance as it was sent, and may be what lowered it since.
  const limit = isUnknown ? undefined : item.current_quantity;

  const schema = useMemo(
    () =>
      createStockTransferFormSchema(
        {
          targetRequired: t("stock.transfer.targetRequired"),
          quantityInvalid: t("stock.move.quantityInvalid"),
          aboveBalance: t("stock.move.aboveBalance", {
            quantity: quantity(item.current_quantity, item.unit),
          }),
          tooLong: t("form.tooLong"),
        },
        limit,
      ),
    [t, quantity, limit, item.current_quantity, item.unit],
  );
  const form = useForm<StockTransferFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultStockTransferFormValues(),
  });

  const submit = useLedgerSubmit({
    form,
    isUnknown,
    onUnknownChange: setIsUnknown,
    send: (values: StockTransferFormValues, key) =>
      Services.stockMovements.transferStock(buildStockTransferInput(item.id, values), key),
    knownFields: STOCK_TRANSFER_ERROR_FIELDS,
    onStored: ({ outgoing }) => {
      toast.success(
        t("stock.transfer.done", { quantity: quantity(outgoing.quantity, outgoing.unit) }),
      );
    },
    close: () => {
      onOpenChange(false);
    },
  });

  const hasTargets = targets.options.length > 0;
  const isTruncated = targets.query.data?.isTruncated ?? false;

  return (
    <StockMoveLayout
      item={item}
      form={form}
      submit={submit}
      isUnknown={isUnknown}
      onOpenChange={onOpenChange}
      title={t("stock.transfer.title", { name: item.name })}
      submitLabel={t("stock.actions.transfer")}
      submitDisabled={!hasTargets}
    >
      {item.sku ? (
        <LookupGate
          label={t("stock.transfer.target")}
          canRead={targets.canReadCampuses}
          noAccess={t("assets.lookups.campus.noAccess")}
          loadError={t("assets.lookups.campus.loadError")}
          query={targets.campuses}
        >
          <LookupGate
            label={t("stock.transfer.target")}
            canRead
            noAccess=""
            loadError={t("stock.transfer.loadError")}
            query={targets.query}
          >
            {!hasTargets && !isTruncated && (
              <p className="text-sm break-words">
                {t("stock.transfer.noTarget", { sku: item.sku, unit: item.unit })}
              </p>
            )}
            {isTruncated && (
              <p className="text-sm text-muted-foreground">{t("stock.transfer.truncated")}</p>
            )}
            {hasTargets && (
              <StockTransferFields
                form={form}
                options={targets.options}
                isLocked={submit.isLocked}
              />
            )}
          </LookupGate>
        </LookupGate>
      ) : (
        <p className="text-sm">{t("stock.transfer.noSku")}</p>
      )}
    </StockMoveLayout>
  );
}
