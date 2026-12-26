"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@schoolhub/ui";

import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { SignedQuantity } from "@/features/inventory/shared/signed-quantity";
import type { InventoryStockAuditItemRecord } from "@/services";
import {
  isCountChanged,
  isCountConflict,
  isCountInvalid,
  savedCount,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import type { useCountSheet } from "./use-count-sheet";

export interface CountRowProps {
  item: InventoryStockAuditItemRecord;
  /** The open count's state; left out where the viewer cannot count: the count is then text. */
  sheet?: ReturnType<typeof useCountSheet>;
}

/**
 * One item of the count sheet. The expected quantity shows only once a count is stored, so nobody
 * counts towards it; a count being changed hides it again.
 */
export function CountRow({ item, sheet }: CountRowProps) {
  const t = useTranslations("inventory.stockAudits.sheet");
  const quantity = useQuantity();
  const id = useId();
  const edit = sheet?.edits[item.stock_item_id];
  const value = edit?.value ?? savedCount(item);
  const error = sheet?.lineErrors[item.stock_item_id];
  const isConflict = isCountConflict(item, edit);
  const message = error ?? (isCountInvalid(value) ? t("quantityInvalid") : undefined);
  const isChanged = isCountChanged(item, value);

  function details() {
    if (value.trim() === "") return t(isChanged ? "cleared" : "notCounted");
    if (isChanged) return t("unsaved");
    if (item.expected_quantity === null || item.variance === null) return null;
    return (
      <>
        {t("expected", { quantity: quantity(item.expected_quantity, item.unit) })}
        {" · "}
        {t("difference")} <SignedQuantity value={item.variance} unit={item.unit} />
      </>
    );
  }

  const nameAndSku = (
    <>
      <span className="block font-medium break-words text-foreground">{item.stock_item_name}</span>
      {item.sku && <bdi className="block text-xs text-muted-foreground">{item.sku}</bdi>}
    </>
  );

  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 grow">
        {sheet ? (
          <label htmlFor={id} className="block">
            {nameAndSku}
          </label>
        ) : (
          nameAndSku
        )}
        <p id={`${id}-details`} className="text-sm text-muted-foreground">
          {details()}
        </p>
        {message && (
          <p id={`${id}-error`} className="text-sm text-destructive">
            {message}
          </p>
        )}
        {isConflict && (
          <p id={`${id}-conflict`} className="text-sm text-destructive">
            {item.counted_quantity === null
              ? t("conflictCleared")
              : t("conflict", { quantity: quantity(item.counted_quantity, item.unit) })}
          </p>
        )}
        {sheet && (isConflict || error) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {isConflict && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t("keepMineOf", { name: item.stock_item_name })}
                onClick={() => {
                  sheet.keepCount(item);
                }}
              >
                {t("keepMine")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t(isConflict ? "useStoredOf" : "undoOf", { name: item.stock_item_name })}
              onClick={() => {
                sheet.undoCount(item);
              }}
            >
              {t(isConflict ? "useStored" : "undo")}
            </Button>
          </div>
        )}
      </div>
      {sheet ? (
        <div className="flex shrink-0 items-center gap-2">
          {/* 16px text: iOS zooms into an input with smaller text. */}
          <Input
            id={id}
            value={value}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="next"
            className="h-12 w-24 text-base"
            aria-invalid={message !== undefined}
            aria-describedby={[
              `${id}-unit`,
              `${id}-details`,
              message && `${id}-error`,
              isConflict && `${id}-conflict`,
            ]
              .filter(Boolean)
              .join(" ")}
            onChange={(event) => {
              sheet.setCount(item, event.target.value);
            }}
          />
          <span id={`${id}-unit`} className="w-12 text-sm break-words text-muted-foreground">
            {item.unit}
          </span>
        </div>
      ) : (
        item.counted_quantity !== null && (
          <p className="shrink-0 font-medium text-foreground">
            {quantity(item.counted_quantity, item.unit)}
          </p>
        )
      )}
    </li>
  );
}
