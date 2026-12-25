"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolToday } from "@/hooks/use-school-today";
import { hasPermission } from "@/lib/permissions";
import { Services, type AssetRecord } from "@/services";
import {
  buildHandoverInput,
  defaultAssignFormValues,
} from "@/services/modules/inventory/assets/assets-helper";
import {
  createAssignFormSchema,
  type AssignFormValues,
} from "@/services/modules/inventory/assets/assets.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AssigneeTypeField, RoomField, StaffField } from "./holder-fields";
import type { PickedStaff } from "./staff-picker";

export interface AssignAssetsDialogProps {
  assets: readonly AssetRecord[];
  /** The register's ticked assets: all are assigned, or none. */
  isBulk?: boolean;
  onOpenChange: (open: boolean) => void;
  onAssigned?: () => void;
}

/**
 * Gives one asset, or every ticked one, to a staff member or a room. The server's refusal, which
 * names the asset by its tag, shows in the dialog, and the selection stays.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function AssignAssetsDialog({
  assets,
  isBulk = false,
  onOpenChange,
  onAssigned,
}: AssignAssetsDialogProps) {
  const t = useTranslations("inventory.assets");
  const tForm = useTranslations("inventory.form");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const today = useSchoolToday();
  const [staff, setStaff] = useState<PickedStaff | null>(null);

  const canReadStaff = hasPermission(user, "staff.staff.view");
  const canReadRooms = hasPermission(user, "timetable.timetable.view");
  const campusIds = new Set(assets.map((asset) => asset.campus_id));
  const campusId = campusIds.size === 1 ? (assets[0]?.campus_id ?? "") : "";

  const schema = useMemo(
    () =>
      createAssignFormSchema(
        {
          staffRequired: t("assign.staffRequired"),
          roomRequired: t("assign.roomRequired"),
          dateInvalid: tForm("dateInvalid"),
          future: tForm("future"),
          dueBeforeAssigned: t("assign.dueBeforeAssigned"),
        },
        today,
      ),
    [t, tForm, today],
  );
  const form = useForm<AssignFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultAssignFormValues(today),
  });
  useDefaultDate(form, "assigned_on", today);
  const toStaff = useWatch({ control: form.control, name: "assignee_type" }) === "staff";

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AssignFormValues) => {
      const input = buildHandoverInput(values);
      const ids = assets.map((asset) => asset.id);
      return isBulk
        ? Services.assets.bulkAssignAssets(ids, input)
        : Services.assets.assignAsset(ids[0] ?? "", input);
    },
    knownFields: [toStaff ? "staff_id" : "room_id", "assigned_on", "due_back_on"],
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("assign.done", { count: assets.length }));
      onAssigned?.();
    },
    close: () => {
      onOpenChange(false);
    },
    // The asset may have moved on since it was read, so what is offered for it is read again.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={
        isBulk
          ? t("assign.bulkTitle", { count: assets.length })
          : t("assign.title", { tag: assets[0]?.asset_tag ?? "" })
      }
      description={isBulk ? t("assign.bulkIntro") : undefined}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("assign.submit")}
      submitDisabled={toStaff ? !canReadStaff : !canReadRooms || campusId === ""}
    >
      <AssigneeTypeField form={form} />
      {toStaff ? (
        <StaffField form={form} canRead={canReadStaff} picked={staff} onPick={setStaff} />
      ) : (
        <RoomField form={form} canRead={canReadRooms} campusId={campusId} />
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField form={form} name="assigned_on" type="date" label={t("assign.assignedOn")} />
        <FormTextField
          form={form}
          name="due_back_on"
          type="date"
          label={t("assign.dueBackOn")}
          description={t("assign.dueBackHint")}
        />
      </div>
    </FormDialogLayout>
  );
}
