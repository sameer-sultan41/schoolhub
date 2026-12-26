"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { useCampusLookup } from "@/features/inventory/assets/use-asset-lookups";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { StockItemPicker } from "@/features/inventory/shared/stock-item-picker";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { Services, type AdjustableStockItem } from "@/services";
import {
  ADJUSTABLE_ITEMS_PAGE_SIZE,
  ADJUSTABLE_ITEMS_RESOURCE,
  ADJUSTMENT_CHANGES,
  ADJUSTMENT_ERROR_FIELDS,
  ADJUSTMENT_REASON_MAX,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments-constant";
import {
  buildAdjustmentInput,
  mapAdjustmentErrors,
  previewBalance,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments-helper";
import {
  createAdjustmentFormSchema,
  type AdjustmentFormValues,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface AdjustStockDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The item to adjust, from its own page; without it the viewer picks one. */
  item?: AdjustableStockItem;
}

/**
 * Asks for a stock adjustment or a write-off. The amount is typed as positive and the change
 * chosen gives it its sign. The balance moves only once another person approves.
 *
 * Mounting contract: mounted only while open, so every open is a fresh form.
 */
export function AdjustStockDialog({ onOpenChange, item }: AdjustStockDialogProps) {
  const t = useTranslations("inventory.stockAdjustments");
  const tForm = useTranslations("inventory.form");
  const tCommon = useTranslations("common");
  const quantity = useQuantity();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const canReadItems = hasPermission(user, "inventory.stock-item.view");
  const campuses = useCampusLookup();
  // A viewer who cannot read campuses sees no "Unavailable" on every item.
  const campusNameOf = (stockItem: AdjustableStockItem) =>
    campuses.canRead ? campuses.nameOf(stockItem.campus_id) : "";
  const [picked, setPicked] = useState<AdjustableStockItem | null>(null);
  const target = item ?? picked;

  const schema = useMemo(
    () =>
      createAdjustmentFormSchema({
        required: tCommon("requiredField"),
        itemRequired: t("form.itemRequired"),
        quantityInvalid: t("form.quantityInvalid"),
        tooLong: tForm("tooLong"),
      }),
    [t, tForm, tCommon],
  );
  const form = useForm<AdjustmentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { stock_item_id: item?.id ?? "", change: "", quantity: "", reason: "" },
  });
  const [change, amount] = useWatch({ control: form.control, name: ["change", "quantity"] });
  const balance = target ? previewBalance(target.current_quantity, change, amount) : null;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: AdjustmentFormValues) => {
      try {
        return await Services.stockAdjustments.createAdjustment(buildAdjustmentInput(values));
      } catch (error) {
        throw mapAdjustmentErrors(error);
      }
    },
    // A given item has no input, so what is wrong with it is the form's own message.
    knownFields: item
      ? ADJUSTMENT_ERROR_FIELDS.filter((field) => field !== "stock_item_id")
      : ADJUSTMENT_ERROR_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("form.done"));
    },
    close: () => {
      onOpenChange(false);
    },
    // The write may be stored although its answer was lost.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={item ? t("form.titleFor", { name: item.name }) : t("form.title")}
      description={t("form.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("form.submit")}
      submitDisabled={item === undefined && !canReadItems}
    >
      {item === undefined && (
        <FormField
          control={form.control}
          name="stock_item_id"
          render={({ field }) => (
            <FormItem>
              <FieldGroup label={t("form.item")}>
                {canReadItems ? (
                  <StockItemPicker
                    triggerLabel={t("form.chooseItem")}
                    searchLabel={t("form.searchItems")}
                    loadError={t("form.itemsLoadError")}
                    resource={ADJUSTABLE_ITEMS_RESOURCE}
                    fetchItems={(search) =>
                      Services.stockItems.fetchStockItemPage({
                        page: 1,
                        pageSize: ADJUSTABLE_ITEMS_PAGE_SIZE,
                        search,
                        ordering: "name",
                      })
                    }
                    hintOf={(option) =>
                      [
                        campusNameOf(option),
                        option.sku,
                        quantity(option.current_quantity, option.unit),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    }
                    onPick={(option) => {
                      setPicked(option);
                      field.onChange(option.id);
                    }}
                    closeOnPick
                  >
                    {picked && (
                      <RemovableChip
                        label={picked.name}
                        className="w-fit"
                        onRemove={() => {
                          setPicked(null);
                          field.onChange("");
                        }}
                      />
                    )}
                  </StockItemPicker>
                ) : (
                  user && <p className="text-sm text-muted-foreground">{t("form.itemsNoAccess")}</p>
                )}
              </FieldGroup>
            </FormItem>
          )}
        />
      )}
      {target && campuses.canRead && (
        <p className="text-sm text-muted-foreground">
          {t("form.itemCampus", { campus: campusNameOf(target) })}
        </p>
      )}
      <FormSelectField
        form={form}
        name="change"
        label={t("form.change")}
        placeholder={t("form.chooseChange")}
        options={ADJUSTMENT_CHANGES.map((id) => ({ id, name: t(`change.${id}`) }))}
      />
      <FormTextField
        form={form}
        name="quantity"
        label={target ? t("form.quantityIn", { unit: target.unit }) : t("form.quantity")}
        inputMode="decimal"
        autoComplete="off"
      />
      {target && (
        <p role="status" className="text-sm text-muted-foreground">
          {balance === null
            ? t("form.balance", { current: quantity(target.current_quantity, target.unit) })
            : t("form.balanceAfter", {
                current: quantity(target.current_quantity, target.unit),
                after: quantity(balance, target.unit),
              })}
        </p>
      )}
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("columns.reason")}</FormLabel>
            <FormControl>
              <Textarea rows={3} maxLength={ADJUSTMENT_REASON_MAX} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
