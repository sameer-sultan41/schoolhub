"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useAssetLookups } from "@/features/inventory/assets/use-asset-lookups";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { OutdatedListNotice } from "@/features/inventory/shared/outdated-list-notice";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCampuses } from "@/hooks/use-reference-data";
import type { PurchaseOrderRecord } from "@/services";
import { PURCHASE_ORDER_NOTES_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import type { PurchaseOrderFormValues } from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { FinanceCategoryField } from "./finance-category-field";
import { OrderLinesField } from "./order-lines-field";

export interface OrderFormFieldsProps {
  form: UseFormReturn<PurchaseOrderFormValues>;
  record?: PurchaseOrderRecord;
  /** Set while the saved lines are no longer the ones this form started from: loads them. */
  onLoadSavedLines?: () => void;
}

/** The order form's fields: the supplier and campus, the lines and the totals they make. */
export function OrderFormFields({ form, record, onLoadSavedLines }: OrderFormFieldsProps) {
  const t = useTranslations("inventory");
  const { campuses, suppliers } = useAssetLookups();
  // The API refuses a closed campus, so only the live ones are offered.
  const activeCampuses = useCampuses({ isActive: true, enabled: campuses.canRead });
  const supplierRecords = useAllSuppliers({ enabled: suppliers.canRead }).data;
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const campusId = useWatch({ control: form.control, name: "campus_id" });
  /** The campus picked while stock lines name another one's items: it waits for the answer. */
  const [askedCampusId, setAskedCampusId] = useState<string | null>(null);

  const supplierOptions = (supplierRecords?.items ?? []).filter(
    (supplier) => supplier.status !== "inactive" || supplier.id === record?.supplier_id,
  );

  function handleCampusPick(picked: string) {
    if (!form.getValues("lines").some((line) => line.stock_item_id !== "")) return;
    form.setValue("campus_id", campusId, { shouldDirty: true });
    setAskedCampusId(picked);
  }

  function changeCampus() {
    if (askedCampusId === null) return;
    form.setValue("campus_id", askedCampusId, { shouldDirty: true });
    lines.replace(form.getValues("lines").filter((line) => line.stock_item_id === ""));
    setAskedCampusId(null);
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <LookupGate
          label={t("purchaseOrders.form.supplier")}
          canRead={suppliers.canRead}
          noAccess={t("assets.lookups.supplier.noAccess")}
          loadError={t("assets.lookups.supplier.loadError")}
          query={suppliers.query}
        >
          <FormSelectField
            form={form}
            name="supplier_id"
            label={t("purchaseOrders.form.supplier")}
            placeholder={t("purchaseOrders.form.chooseSupplier")}
            options={withStoredOption(
              supplierOptions,
              record?.supplier_id ?? "",
              record?.supplier_name ?? "",
            )}
            description={
              supplierRecords?.isTruncated
                ? t("assets.form.suppliersTruncated", { count: supplierRecords.items.length })
                : undefined
            }
          />
        </LookupGate>
        <LookupGate
          label={t("purchaseOrders.form.campus")}
          canRead={campuses.canRead}
          noAccess={t("assets.lookups.campus.noAccess")}
          loadError={t("assets.lookups.campus.loadError")}
          query={activeCampuses}
        >
          <FormSelectField
            form={form}
            name="campus_id"
            label={t("purchaseOrders.form.campus")}
            placeholder={t("purchaseOrders.form.chooseCampus")}
            options={withStoredOption(
              activeCampuses.data ?? [],
              record?.campus_id ?? "",
              record?.campus_name ?? "",
            )}
            onPick={handleCampusPick}
          />
        </LookupGate>
        <FormTextField
          form={form}
          name="expected_date"
          type="date"
          label={t("purchaseOrders.form.expectedDate")}
        />
        <FormTextField
          form={form}
          name="tax_amount"
          label={t("purchaseOrders.form.taxAmount")}
          inputMode="decimal"
        />
      </div>
      <FinanceCategoryField
        form={form}
        name="expense_category_id"
        savedId={record?.expense_category_id ?? null}
        hint={t("purchaseOrders.category.orderHint")}
      />
      <OutdatedListNotice
        message={t("purchaseOrders.lines.outdated")}
        loadLabel={t("purchaseOrders.lines.loadSaved")}
        onLoad={onLoadSavedLines}
      />
      <OrderLinesField
        form={form}
        lines={lines}
        campusId={campusId}
        storedLines={record?.lines ?? []}
      />
      <FormField
        control={form.control}
        name="notes"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("purchaseOrders.form.notes")}</FormLabel>
            <FormControl>
              <Textarea rows={3} maxLength={PURCHASE_ORDER_NOTES_MAX} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {askedCampusId !== null && (
        <ResponsiveAlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setAskedCampusId(null);
          }}
          title={t("purchaseOrders.changeCampus.title")}
          description={t("purchaseOrders.changeCampus.intro")}
          confirmLabel={t("purchaseOrders.changeCampus.submit")}
          onConfirm={changeCampus}
          isPending={false}
        />
      )}
    </>
  );
}
