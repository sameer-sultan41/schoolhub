"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { formatDecimal } from "@/lib/format-decimal";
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
import { StockTransferFields } from "./stock-transfer-fields";
import { useMoveOutcome } from "./use-move-outcome";
import { useStockMoveSubmit } from "./use-stock-move-submit";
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
 * with its own idempotency key.
 */
export function StockTransferDialog({ item, onOpenChange }: StockTransferDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const targets = useTransferTargets(item);
  const outcome = useMoveOutcome(item.current_quantity);
  const { limit } = outcome;

  const schema = useMemo(
    () =>
      createStockTransferFormSchema(
        {
          targetRequired: t("stock.transfer.targetRequired"),
          quantityInvalid: t("stock.move.quantityInvalid"),
          aboveBalance: t("stock.move.aboveBalance", {
            quantity: formatDecimal(locale, limit),
            unit: item.unit,
          }),
          tooLong: t("form.tooLong"),
        },
        limit,
      ),
    [t, locale, limit, item.unit],
  );
  const form = useForm<StockTransferFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultStockTransferFormValues(),
  });

  const { handleSubmit, formError, isPending } = useStockMoveSubmit({
    form,
    outcome,
    move: (values, key) =>
      Services.stockMovements.transferStock(buildStockTransferInput(item.id, values), key),
    knownFields: STOCK_TRANSFER_ERROR_FIELDS,
    onMoved: ({ outgoing }) => {
      toast.success(
        t("stock.transfer.done", {
          quantity: formatDecimal(locale, outgoing.quantity),
          unit: outgoing.unit,
        }),
      );
      onOpenChange(false);
    },
  });

  const hasTargets = targets.options.length > 0;
  const isTruncated = targets.query.data?.isTruncated ?? false;

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("stock.transfer.title", { name: item.name })}
      description={t("stock.move.inStock", {
        quantity: formatDecimal(locale, item.current_quantity),
        unit: item.unit,
      })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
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
            {hasTargets && <StockTransferFields form={form} options={targets.options} />}
          </LookupGate>
        </LookupGate>
      ) : (
        <p className="text-sm">{t("stock.transfer.noSku")}</p>
      )}
    </FormDialogLayout>
  );
}
