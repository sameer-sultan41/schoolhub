"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { withStoredOption } from "@/features/inventory/assets/use-asset-lookups";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { NO_ASSET_REFERENCE_OPTION } from "@/services/modules/inventory/assets/assets-constant";
import { LookupGate } from "./lookup-gate";

export interface SupplierFieldProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  name: Path<TValues>;
  /** The stored supplier, kept as an option when it is inactive or cannot be read. */
  storedId: string | null | undefined;
  disabled?: boolean;
}

/** An optional supplier: the active ones, or a sentence for a viewer who may not read them. */
export function SupplierField<TValues extends FieldValues>({
  form,
  name,
  storedId,
  disabled,
}: SupplierFieldProps<TValues>) {
  const t = useTranslations("inventory.assets");
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "inventory.supplier.view");
  const suppliers = useAllSuppliers({ enabled: canRead });
  const records = suppliers.data;
  const options = (records?.items ?? []).filter(
    (supplier) => supplier.status !== "inactive" || supplier.id === storedId,
  );

  return (
    <LookupGate
      label={t("form.supplier")}
      canRead={canRead}
      noAccess={t("lookups.supplier.noAccess")}
      loadError={t("lookups.supplier.loadError")}
      query={suppliers}
    >
      <FormSelectField
        form={form}
        name={name}
        label={t("form.supplier")}
        placeholder={t("form.none")}
        options={withStoredOption(options, storedId ?? "", t("unavailable"))}
        emptyOption={{ value: NO_ASSET_REFERENCE_OPTION, label: t("form.none") }}
        disabled={disabled}
        description={
          records?.isTruncated
            ? t("form.suppliersTruncated", { count: records.items.length })
            : undefined
        }
      />
    </LookupGate>
  );
}
