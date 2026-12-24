"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { PhotoUploadField } from "@/components/photo-upload-field";
import { ASSET_CONDITION_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCampuses } from "@/hooks/use-reference-data";
import { enumLabel } from "@/lib/enum-label";
import type { AssetRecord } from "@/services";
import {
  ASSET_PHOTO_MIME_TYPES,
  ASSET_PHOTO_PURPOSE,
} from "@/services/modules/files/files-constant";
import {
  ASSET_CONDITIONS,
  ASSET_NAME_MAX,
  ASSET_SERIAL_NO_MAX,
  ASSET_TAG_MAX,
  NO_ASSET_REFERENCE_OPTION,
} from "@/services/modules/inventory/assets/assets-constant";
import { isActionAllowed } from "@/services/modules/inventory/assets/assets-helper";
import type { AssetFormValues } from "@/services/modules/inventory/assets/assets.schema";
import { useAssetLookups, withStoredOption } from "./use-asset-lookups";
import { useAssetPhoto } from "./use-asset-photo";

/** The dialog unmounts this field when it closes, so an upload never outlives its session. */
const SAME_SESSION = () => () => true;

export interface AssetFormFieldsProps {
  form: UseFormReturn<AssetFormValues>;
  record?: AssetRecord;
  /** A state setter: Save waits for an upload. */
  onUploadingChange: (uploading: boolean) => void;
}

/** The asset form's fields. Status and holder are not here: only the actions change them. */
export function AssetFormFields({ form, record, onUploadingChange }: AssetFormFieldsProps) {
  const t = useTranslations("inventory");
  const { categories, campuses, suppliers } = useAssetLookups();
  // The API refuses a closed campus, so only the live ones are offered.
  const activeCampuses = useCampuses({ isActive: true, enabled: campuses.canRead });
  const supplierRecords = useAllSuppliers({ enabled: suppliers.canRead }).data;
  const photo = useAssetPhoto(record);
  const [name, photoFileId] = useWatch({
    control: form.control,
    name: ["name", "photo_file_id"],
  });
  const unavailable = t("assets.unavailable");
  const isCampusLocked = record !== undefined && !isActionAllowed("changeCampus", record.status);
  const supplierOptions = (supplierRecords?.items ?? []).filter(
    (supplier) => supplier.status !== "inactive" || supplier.id === record?.supplier_id,
  );
  const none = { value: NO_ASSET_REFERENCE_OPTION, label: t("assets.form.none") };

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="name"
          label={t("assets.form.name")}
          maxLength={ASSET_NAME_MAX}
        />
        <FormTextField
          form={form}
          name="asset_tag"
          label={t("assets.form.tag")}
          maxLength={ASSET_TAG_MAX}
          description={record ? undefined : t("assets.form.tagHint")}
        />
        <LookupGate
          label={t("assets.form.category")}
          canRead={categories.canRead}
          noAccess={t("assets.lookups.category.noAccess")}
          loadError={t("assets.lookups.category.loadError")}
          query={categories.query}
        >
          <FormSelectField
            form={form}
            name="asset_category_id"
            label={t("assets.form.category")}
            placeholder={none.label}
            options={withStoredOption(
              categories.options,
              record?.asset_category_id ?? "",
              unavailable,
            )}
            emptyOption={none}
          />
        </LookupGate>
        <FormTextField
          form={form}
          name="serial_no"
          label={t("assets.form.serialNo")}
          maxLength={ASSET_SERIAL_NO_MAX}
        />
        <LookupGate
          label={t("assets.form.campus")}
          canRead={campuses.canRead}
          noAccess={t("assets.lookups.campus.noAccess")}
          loadError={t("assets.lookups.campus.loadError")}
          query={activeCampuses}
        >
          <FormSelectField
            form={form}
            name="campus_id"
            label={t("assets.form.campus")}
            placeholder={t("assets.form.chooseCampus")}
            options={withStoredOption(
              activeCampuses.data ?? [],
              record?.campus_id ?? "",
              campuses.nameOf(record?.campus_id),
            )}
            disabled={isCampusLocked}
            description={isCampusLocked ? t("assets.form.campusLocked") : undefined}
          />
        </LookupGate>
        <FormSelectField
          form={form}
          name="condition"
          label={t("assets.form.condition")}
          placeholder={t("assets.form.condition")}
          options={ASSET_CONDITIONS.map((condition) => ({
            id: condition,
            name: enumLabel(t, ASSET_CONDITION_LABEL_KEY, condition),
          }))}
        />
        <LookupGate
          label={t("assets.form.supplier")}
          canRead={suppliers.canRead}
          noAccess={t("assets.lookups.supplier.noAccess")}
          loadError={t("assets.lookups.supplier.loadError")}
          query={suppliers.query}
        >
          <FormSelectField
            form={form}
            name="supplier_id"
            label={t("assets.form.supplier")}
            placeholder={none.label}
            options={withStoredOption(supplierOptions, record?.supplier_id ?? "", unavailable)}
            emptyOption={none}
            description={
              supplierRecords?.isTruncated
                ? t("assets.form.suppliersTruncated", { count: supplierRecords.items.length })
                : undefined
            }
          />
        </LookupGate>
        <FormTextField
          form={form}
          name="purchase_cost"
          label={t("assets.form.purchaseCost")}
          inputMode="decimal"
        />
        <FormTextField
          form={form}
          name="purchase_date"
          type="date"
          label={t("assets.form.purchaseDate")}
        />
        <FormTextField
          form={form}
          name="warranty_expiry"
          type="date"
          label={t("assets.form.warrantyExpiry")}
        />
      </div>
      <PhotoUploadField
        form={form}
        fileIdField="photo_file_id"
        fallbackName={name}
        uploadPurpose={ASSET_PHOTO_PURPOSE}
        savedPhotoFileId={record?.photo_file_id}
        savedPhotoUrl={photo.data}
        onUploadStart={SAME_SESSION}
        onUploadingChange={onUploadingChange}
        accept={ASSET_PHOTO_MIME_TYPES.join(",")}
      />
      {photoFileId !== "" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            form.setValue("photo_file_id", "", { shouldDirty: true });
          }}
        >
          {t("assets.form.removePhoto")}
        </Button>
      )}
    </>
  );
}
