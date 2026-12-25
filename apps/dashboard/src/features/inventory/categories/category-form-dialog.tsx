"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Skeleton } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { Services, type AssetCategoryRecord } from "@/services";
import {
  ASSET_CATEGORY_ERROR_FIELDS,
  ASSET_CATEGORY_NAME_MAX,
  NO_PARENT_OPTION,
} from "@/services/modules/inventory/asset-categories/asset-categories-constant";
import {
  buildAssetCategoryInput,
  buildAssetCategoryUpdateInput,
  defaultAssetCategoryFormValues,
  parentOptions,
  recordToAssetCategoryFormValues,
} from "@/services/modules/inventory/asset-categories/asset-categories-helper";
import {
  createAssetCategoryFormSchema,
  type AssetCategoryFormValues,
} from "@/services/modules/inventory/asset-categories/asset-categories.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useAssetCategories } from "./use-asset-categories";

export interface CategoryFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The live category to edit; omitted to add one. */
  record?: AssetCategoryRecord;
  /** The parent a new category starts under. */
  parentId?: string;
}

/**
 * Adds a category, or renames, moves or re-rates one and sends only what was changed here. A
 * refetch while it is open updates an untouched form and leaves a touched one alone. The parent
 * picker leaves out the category itself and everything under it.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function CategoryFormDialog({
  open,
  onOpenChange,
  record,
  parentId,
}: CategoryFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const categories = useAssetCategories();

  const schema = useMemo(
    () =>
      createAssetCategoryFormSchema({
        required: tCommon("requiredField"),
        tooLong: t("form.tooLong"),
        rateInvalid: t("categories.form.rateInvalid"),
      }),
    [t, tCommon],
  );
  const form = useForm<AssetCategoryFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record
      ? recordToAssetCategoryFormValues(record)
      : defaultAssetCategoryFormValues(parentId),
  });

  useFreshForm({ form, record, toValues: recordToAssetCategoryFormValues });
  const { isDirty, defaultValues } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AssetCategoryFormValues) =>
      record
        ? Services.assetCategories.updateAssetCategory(
            record.id,
            // Against what the form started from, so another user's edit since is not undone.
            buildAssetCategoryUpdateInput(values, {
              ...recordToAssetCategoryFormValues(record),
              ...defaultValues,
            }),
          )
        : Services.assetCategories.createAssetCategory(buildAssetCategoryInput(values)),
    knownFields: ASSET_CATEGORY_ERROR_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("categories.saved"));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  const items = categories.data?.items;
  const options = useMemo(() => {
    const listed = parentOptions(items ?? [], record?.id);
    const saved = record?.parent_id;
    // The saved parent stays selectable when a shortened list does not hold it.
    return !saved || listed.some((option) => option.id === saved)
      ? listed
      : [...listed, { id: saved, name: t("categories.form.unlistedParent") }];
  }, [items, record, t]);

  function parentField() {
    if (items) {
      return (
        <FormSelectField
          form={form}
          name="parent_id"
          label={t("categories.form.parent")}
          placeholder={t("categories.form.noParent")}
          options={options}
          emptyOption={{ value: NO_PARENT_OPTION, label: t("categories.form.noParent") }}
        />
      );
    }
    if (categories.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(categories.error, tErrors, t("categories.loadError"))}
          onRetry={() => {
            void categories.refetch();
          }}
        />
      );
    }
    return <Skeleton className="h-9 w-full" />;
  }

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t(record ? "categories.form.editTitle" : "categories.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={!items || (record !== undefined && !isDirty)}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("categories.form.name")}
        maxLength={ASSET_CATEGORY_NAME_MAX}
      />
      {parentField()}
      <FormTextField
        form={form}
        name="depreciation_rate"
        label={t("categories.form.rate")}
        description={t("categories.form.rateHint")}
        inputMode="decimal"
      />
    </FormDialogLayout>
  );
}
