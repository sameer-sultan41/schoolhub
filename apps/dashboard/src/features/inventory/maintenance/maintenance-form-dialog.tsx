"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { MayExistNotice, useMayExist } from "@/features/inventory/shared/may-exist-notice";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolToday } from "@/hooks/use-school-today";
import { hasPermission } from "@/lib/permissions";
import { Services, type AssetMaintenanceRecord } from "@/services";
import { MAINTENANCE_ERROR_FIELDS } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import {
  buildMaintenanceInput,
  buildMaintenanceUpdateInput,
  defaultMaintenanceFormValues,
  recordToMaintenanceFormValues,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-helper";
import {
  createMaintenanceFormSchema,
  type MaintenanceFormValues,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import type { PickedAsset } from "./asset-picker";
import { MaintenanceFormFields } from "./maintenance-form-fields";
import { useCostCategory } from "./use-cost-category";

export interface MaintenanceFormDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The live record to edit; omitted to schedule one. */
  record?: AssetMaintenanceRecord;
  /** The asset to schedule work for; omitted to pick one. */
  asset?: PickedAsset;
}

/**
 * Schedules work on an asset, or edits a record and sends only what was changed here. A refetch
 * while it is open updates an untouched form and leaves a touched one alone.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function MaintenanceFormDialog({ onOpenChange, record, asset }: MaintenanceFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const today = useSchoolToday();
  const { canPick } = useCostCategory();
  const suppliers = useAllSuppliers({ enabled: hasPermission(user, "inventory.supplier.view") });
  const isNew = record === undefined;
  const { mayExist, onError } = useMayExist(isNew);
  const isCompleted = record?.status === "completed";
  const fixedAssetLabel = record ? `${record.asset_tag} ${record.asset_name}` : asset?.label;

  const schema = useMemo(
    () =>
      createMaintenanceFormSchema(
        {
          assetRequired: t("maintenance.form.assetRequired"),
          amountInvalid: t("form.amountInvalid"),
          dateInvalid: t("form.dateInvalid"),
          future: t("form.future"),
          nextDueTooEarly: t("maintenance.form.nextDueTooEarly"),
        },
        { isCompleted, today },
      ),
    [t, isCompleted, today],
  );
  const form = useForm<MaintenanceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record
      ? recordToMaintenanceFormValues(record)
      : defaultMaintenanceFormValues(asset?.id),
  });
  useFreshForm({ form, record, toValues: recordToMaintenanceFormValues });
  const { isDirty, defaultValues } = form.formState;
  // The asset picker is a sentence for them, so the form could never be sent.
  const cannotPickAsset =
    fixedAssetLabel === undefined &&
    user !== undefined &&
    !hasPermission(user, "inventory.asset.view");

  /** Whether each field that is not always there has its input; the rest always do. */
  const isShown: Partial<Record<(typeof MAINTENANCE_ERROR_FIELDS)[number], boolean>> = {
    asset_id: fixedAssetLabel === undefined,
    performed_on: isCompleted,
    supplier_id: suppliers.data !== undefined,
    expense_category_id: canPick,
  };

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: MaintenanceFormValues) =>
      record
        ? Services.assetMaintenance.updateMaintenance(
            record.id,
            // Against what the form started from, so another user's edit since is not undone.
            buildMaintenanceUpdateInput(values, {
              ...recordToMaintenanceFormValues(record),
              ...defaultValues,
            }),
          )
        : Services.assetMaintenance.createMaintenance(buildMaintenanceInput(values)),
    knownFields: MAINTENANCE_ERROR_FIELDS.filter((field) => isShown[field] ?? true),
    onSuccess: (saved) => {
      invalidateInventory();
      toast.success(
        t(isNew ? "maintenance.scheduledDone" : "maintenance.saved", { tag: saved.asset_tag }),
      );
    },
    close: () => {
      onOpenChange(false);
    },
    onError,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t(isNew ? "maintenance.form.createTitle" : "maintenance.form.editTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={cannotPickAsset || (!isNew && !isDirty)}
    >
      {mayExist && <MayExistNotice />}
      <MaintenanceFormFields form={form} record={record} fixedAssetLabel={fixedAssetLabel} />
    </FormDialogLayout>
  );
}
