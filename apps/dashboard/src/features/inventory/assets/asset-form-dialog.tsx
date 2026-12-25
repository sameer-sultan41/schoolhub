"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { MayExistNotice, useMayExist } from "@/features/inventory/shared/may-exist-notice";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useCampuses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { Services, type AssetRecord } from "@/services";
import { ASSET_ERROR_FIELDS } from "@/services/modules/inventory/assets/assets-constant";
import {
  buildAssetInput,
  buildAssetUpdateInput,
  defaultAssetFormValues,
  recordToAssetFormValues,
} from "@/services/modules/inventory/assets/assets-helper";
import {
  createAssetFormSchema,
  type AssetFormValues,
} from "@/services/modules/inventory/assets/assets.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AssetFormFields } from "./asset-form-fields";

export interface AssetFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The live asset to edit; omitted to add one. */
  record?: AssetRecord;
}

/**
 * Adds an asset, or edits one and sends only what was changed here. A refetch while it is open
 * updates an untouched form and leaves a touched one alone.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function AssetFormDialog({ open, onOpenChange, record }: AssetFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [isUploading, setIsUploading] = useState(false);
  const isNew = record === undefined;
  const { mayExist, onError } = useMayExist(isNew);
  const { data: user } = useCurrentUser();
  const campuses = useCampuses({
    isActive: true,
    enabled: hasPermission(user, "school.campus.view"),
  });

  const schema = useMemo(
    () =>
      createAssetFormSchema(
        {
          required: tCommon("requiredField"),
          tooLong: t("form.tooLong"),
          amountInvalid: t("form.amountInvalid"),
          dateInvalid: t("form.dateInvalid"),
        },
        { isNew },
      ),
    [t, tCommon, isNew],
  );
  const form = useForm<AssetFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToAssetFormValues(record) : defaultAssetFormValues(),
  });
  useFreshForm({ form, record, toValues: recordToAssetFormValues });
  const { isDirty, defaultValues } = form.formState;
  // A new asset needs a campus, so there is nothing to save until one can be picked.
  const isCampusMissing = isNew && campuses.data === undefined;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AssetFormValues) =>
      record
        ? Services.assets.updateAsset(
            record.id,
            // Against what the form started from, so another user's edit since is not undone.
            buildAssetUpdateInput(values, {
              ...recordToAssetFormValues(record),
              ...defaultValues,
            }),
          )
        : Services.assets.createAsset(buildAssetInput(values)),
    knownFields: ASSET_ERROR_FIELDS,
    onSuccess: (saved) => {
      invalidateInventory();
      toast.success(t("assets.saved", { tag: saved.asset_tag ?? "" }));
    },
    close: () => {
      onOpenChange(false);
    },
    onError,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t(isNew ? "assets.form.createTitle" : "assets.form.editTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isUploading || isCampusMissing || (!isNew && !isDirty)}
    >
      {mayExist && <MayExistNotice />}
      <AssetFormFields form={form} record={record} onUploadingChange={setIsUploading} />
    </FormDialogLayout>
  );
}
