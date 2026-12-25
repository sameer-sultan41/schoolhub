"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  Button,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";
import { Trash2 } from "lucide-react";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { StockItemPicker } from "@/features/inventory/shared/stock-item-picker";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import {
  STOCK_CATALOG_PAGE_SIZE,
  STOCK_CATALOG_RESOURCE,
  STOCK_REQUEST_ERROR_FIELDS,
  STOCK_REQUEST_LINES_MAX,
  STOCK_REQUEST_PURPOSE_MAX,
} from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import {
  buildStockRequestInput,
  emptyStockRequestForm,
  lineQuantityField,
  mapRequestLineErrors,
} from "@/services/modules/inventory/stock-requests/stock-requests-helper";
import {
  createStockRequestFormSchema,
  type StockRequestFormValues,
} from "@/services/modules/inventory/stock-requests/stock-requests.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ItemsGroup } from "./items-group";
import { RequestCampusField, useRequestCampuses } from "./request-campus-field";

export interface RequestFormDialogProps {
  onOpenChange: (open: boolean) => void;
}

/**
 * Asks for stock: a campus, then its catalog items by name and unit. What is in stock and what it
 * costs is never shown here. Mounted only while open, so every open is a fresh form.
 */
export function RequestFormDialog({ onOpenChange }: RequestFormDialogProps) {
  const t = useTranslations("inventory.stockRequests");
  const tForm = useTranslations("inventory.form");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createStockRequestFormSchema({
        required: tCommon("requiredField"),
        dateInvalid: tForm("dateInvalid"),
        tooLong: tForm("tooLong"),
        quantityInvalid: t("form.quantityInvalid"),
        itemsRequired: t("form.itemsRequired"),
        tooManyItems: t("form.itemsLimit", { max: STOCK_REQUEST_LINES_MAX }),
      }),
    [t, tForm, tCommon],
  );
  const form = useForm<StockRequestFormValues>({
    resolver: zodResolver(schema),
    defaultValues: emptyStockRequestForm(),
  });
  const campuses = useRequestCampuses();
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "items" });
  const campusId = useWatch({ control: form.control, name: "campus_id" });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: StockRequestFormValues) => {
      const input = buildStockRequestInput(values);
      try {
        return await Services.stockRequests.createRequest(input);
      } catch (error) {
        throw mapRequestLineErrors(error, input.items, values.items);
      }
    },
    knownFields: () => [
      ...STOCK_REQUEST_ERROR_FIELDS,
      ...form.getValues("items").map((_, index) => lineQuantityField(index)),
    ],
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("form.done"));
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
      title={t("form.title")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("form.submit")}
      submitDisabled={campuses.data?.length === 0}
    >
      <RequestCampusField
        form={form}
        campuses={campuses}
        onPick={() => {
          // Another campus has other items.
          remove();
        }}
      />
      <ItemsGroup form={form} label={t("form.items")}>
        <p className="text-sm font-medium text-foreground">{t("form.items")}</p>
        {fields.map((line, index) => (
          <div key={line.id} className="flex items-start gap-2">
            <div className="min-w-0 grow">
              <FormTextField
                form={form}
                name={lineQuantityField(index)}
                label={t("form.lineQuantity", { name: line.name, unit: line.unit })}
                inputMode="decimal"
                autoComplete="off"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              mode="icon"
              size="sm"
              className="mt-6"
              aria-label={t("form.removeItem", { name: line.name })}
              title={t("form.removeItem", { name: line.name })}
              onClick={() => {
                remove(index);
              }}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          </div>
        ))}
        {campusId === "" && campuses.data?.length !== 0 && (
          <p className="text-sm text-muted-foreground">{t("form.campusFirst")}</p>
        )}
        {fields.length >= STOCK_REQUEST_LINES_MAX && (
          <p className="text-sm text-muted-foreground">
            {t("form.itemsLimit", { max: STOCK_REQUEST_LINES_MAX })}
          </p>
        )}
        {campusId !== "" && fields.length < STOCK_REQUEST_LINES_MAX && (
          <StockItemPicker
            triggerLabel={t("form.addItem")}
            searchLabel={t("form.searchItems")}
            loadError={t("form.itemsLoadError")}
            resource={STOCK_CATALOG_RESOURCE}
            params={{ campusId }}
            fetchItems={async (search) => {
              const { items } = await Services.stockRequests.fetchCatalogPage({
                campusId,
                search,
                page: 1,
                pageSize: STOCK_CATALOG_PAGE_SIZE,
                ordering: "name",
              });
              return items;
            }}
            hintOf={(item) => item.unit}
            excludeIds={fields.map((line) => line.item_id)}
            onPick={({ id, name, unit }) => {
              append({ item_id: id, name, unit, quantity: "" });
            }}
            closeOnPick
          />
        )}
      </ItemsGroup>
      <FormTextField
        form={form}
        name="needed_by"
        type="date"
        label={t("columns.neededBy")}
        description={t("form.optional")}
      />
      <FormField
        control={form.control}
        name="purpose"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("form.purpose")}</FormLabel>
            <FormControl>
              <Textarea rows={3} maxLength={STOCK_REQUEST_PURPOSE_MAX} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
