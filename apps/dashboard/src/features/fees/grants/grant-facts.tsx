import { EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { DiscountRecord, DiscountType } from "@/services";

type FeesTranslator = (key: string, values?: Record<string, string>) => string;

/** "20%" or an amount of money, by the grant's type. */
export function grantValueText(locale: string, type: DiscountType, value: string): string {
  return type === "percent" ? `${formatDecimal(locale, value)}%` : formatMoney(locale, value);
}

/** The dates a discount applies between, or "No end date". */
export function discountValidityText(
  t: FeesTranslator,
  locale: string,
  { valid_from: from, valid_to: to }: Pick<DiscountRecord, "valid_from" | "valid_to">,
): string {
  if (!from && !to) return t("grants.discounts.validity.always");
  return [
    from && t("grants.discounts.validity.from", { date: formatDate(from, locale) }),
    to && t("grants.discounts.validity.to", { date: formatDate(to, locale) }),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Free text a grant may not have. */
export function optionalText(value: string | null | undefined): string {
  return value?.trim() || EMPTY_VALUE;
}
