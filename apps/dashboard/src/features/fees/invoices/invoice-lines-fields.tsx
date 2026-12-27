"use client";

import { useLocale, useTranslations } from "next-intl";
import { useWatch, type UseFieldArrayReturn, type UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";
import { Plus, Trash2 } from "lucide-react";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { formatMoney } from "@/lib/format-decimal";
import {
  ONE_OFF_INVOICE_DESCRIPTION_MAX,
  ONE_OFF_INVOICE_MAX_LINES,
} from "@/services/modules/fee-invoices/fee-invoices-constant";
import type { OneOffInvoiceFormValues } from "@/services/modules/fee-invoices/fee-invoices.schema";
import {
  amountToCents,
  centsToDecimal,
} from "@/services/modules/ledger-entries/ledger-entries-helper";

export interface InvoiceLinesFieldsProps {
  form: UseFormReturn<OneOffInvoiceFormValues>;
  fields: UseFieldArrayReturn<OneOffInvoiceFormValues, "lines">["fields"];
  onAdd: () => void;
  onRemove: (index: number) => void;
  heads: readonly { id: string; name: string }[];
}

/** A one-off invoice's lines: what each is for and its amount, with the running total beneath. */
export function InvoiceLinesFields({
  form,
  fields,
  onAdd,
  onRemove,
  heads,
}: InvoiceLinesFieldsProps) {
  const t = useTranslations("fees.invoices.create");
  const locale = useLocale();
  const lines = useWatch({ control: form.control, name: "lines" });
  const total = lines.reduce((sum, line) => sum + amountToCents(line.amount), 0);

  return (
    <div className="space-y-3">
      {fields.map((field, index) => (
        <fieldset key={field.id} className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium text-foreground">
            {t("line", { number: index + 1 })}
          </legend>
          <FormSelectField
            form={form}
            name={`lines.${index}.fee_head`}
            label={t("feeHead")}
            placeholder={t("feeHeadPlaceholder")}
            options={heads}
          />
          <FormTextField
            form={form}
            name={`lines.${index}.description`}
            label={t("description")}
            maxLength={ONE_OFF_INVOICE_DESCRIPTION_MAX}
            dir="auto"
          />
          <FormTextField
            form={form}
            name={`lines.${index}.amount`}
            label={t("amount")}
            inputMode="decimal"
          />
          {fields.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onRemove(index);
              }}
            >
              <Trash2 aria-hidden="true" />
              {t("removeLine", { number: index + 1 })}
            </Button>
          )}
        </fieldset>
      ))}
      {fields.length < ONE_OFF_INVOICE_MAX_LINES && (
        <Button type="button" variant="outline" size="sm" onClick={onAdd}>
          <Plus aria-hidden="true" />
          {t("addLine")}
        </Button>
      )}
      <p role="status" className="text-sm font-medium text-foreground tabular-nums">
        {t("total", { total: formatMoney(locale, centsToDecimal(total)) })}
      </p>
    </div>
  );
}
