"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@schoolhub/ui";

import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { SignedQuantity } from "@/features/inventory/stock-adjustments/signed-quantity";
import type { StockAuditItemRecord } from "@/services";
import {
  isCountChanged,
  isCountInvalid,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";

export interface CountRowProps {
  item: StockAuditItemRecord;
  /** What its input shows; blank means not counted. */
  value: string;
  /** The server's reason for refusing this count. */
  error: string | undefined;
  /** Left out where the viewer cannot count: the count is then plain text. */
  onChange?: (value: string) => void;
}

/**
 * One item of the count sheet. The expected quantity shows only once a count is stored, so nobody
 * counts towards it; a count being changed hides it again.
 */
export function CountRow({ item, value, error, onChange }: CountRowProps) {
  const t = useTranslations("inventory.stockAudits.sheet");
  const quantity = useQuantity();
  const id = useId();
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
        {onChange ? (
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
      </div>
      {onChange ? (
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
            aria-describedby={`${id}-unit ${id}-details${message ? ` ${id}-error` : ""}`}
            onChange={(event) => {
              onChange(event.target.value);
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
