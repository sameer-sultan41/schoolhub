"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import {
  Alert,
  AlertDescription,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { MAINTENANCE_TYPE_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { SupplierField } from "@/features/inventory/shared/supplier-field";
import { useCurrentUser } from "@/hooks/use-current-user";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import type { AssetMaintenanceRecord } from "@/services";
import { MAINTENANCE_TYPES } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { isWithFinance } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-helper";
import type { MaintenanceFormValues } from "@/services/modules/inventory/asset-maintenance/asset-maintenance.schema";
import { AssetPicker, type PickedAsset } from "./asset-picker";
import { CostFields } from "./cost-fields";

export interface MaintenanceFormFieldsProps {
  form: UseFormReturn<MaintenanceFormValues>;
  record?: AssetMaintenanceRecord;
  /** The asset the form was opened for; without one, it is picked here. */
  fixedAssetLabel?: string;
}

/** The schedule and edit form's fields. The status is not here: only the actions change it. */
export function MaintenanceFormFields({
  form,
  record,
  fixedAssetLabel,
}: MaintenanceFormFieldsProps) {
  const t = useTranslations("inventory");
  const isLocked = record !== undefined && isWithFinance(record);

  return (
    <>
      {fixedAssetLabel === undefined ? (
        <AssetField form={form} />
      ) : (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("maintenance.form.asset")}: </span>
          <bdi className="font-medium">{fixedAssetLabel}</bdi>
        </p>
      )}
      {isLocked && (
        <Alert variant="info" appearance="light">
          <AlertDescription>{t("maintenance.form.withFinance")}</AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="maintenance_type"
          label={t("maintenance.form.type")}
          placeholder={t("maintenance.form.type")}
          options={MAINTENANCE_TYPES.map((type) => ({
            id: type,
            name: enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, type),
          }))}
        />
        <FormTextField
          form={form}
          name="scheduled_on"
          type="date"
          label={t("maintenance.form.scheduledOn")}
        />
        {record?.status === "completed" && (
          <FormTextField
            form={form}
            name="performed_on"
            type="date"
            label={t("maintenance.form.performedOn")}
            disabled={isLocked}
          />
        )}
        <FormTextField
          form={form}
          name="next_due_on"
          type="date"
          label={t("maintenance.form.nextDueOn")}
        />
        <SupplierField
          form={form}
          name="supplier_id"
          storedId={record?.supplier_id}
          disabled={isLocked}
        />
      </div>
      <FormField
        control={form.control}
        name="description"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("maintenance.form.description")}</FormLabel>
            <FormControl>
              <Textarea rows={3} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <CostFields
        form={form}
        savedCategoryId={record?.expense_category_id ?? null}
        disabled={isLocked}
      />
    </>
  );
}

function AssetField({ form }: Pick<MaintenanceFormFieldsProps, "form">) {
  const t = useTranslations("inventory.maintenance");
  const { data: user } = useCurrentUser();
  const [picked, setPicked] = useState<PickedAsset | null>(null);

  if (user && !hasPermission(user, "inventory.asset.view")) {
    return <p className="text-sm text-muted-foreground">{t("assetPicker.noAccess")}</p>;
  }
  return (
    <FormField
      control={form.control}
      name="asset_id"
      render={({ field }) => (
        <FormItem>
          <FieldGroup label={t("form.asset")}>
            <AssetPicker
              value={picked}
              onChange={(asset) => {
                setPicked(asset);
                field.onChange(asset?.id ?? "");
              }}
              triggerLabel={t("form.chooseAsset")}
            />
          </FieldGroup>
        </FormItem>
      )}
    />
  );
}
