"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  Alert,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { MAINTENANCE_TYPE_KEYS } from "@/features/transport/shared/transport-labels";
import { withCurrentOption } from "@/features/transport/shared/with-current-option";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { Services, type MaintenanceRecord } from "@/services";
import {
  MAINTENANCE_ERROR_FIELDS,
  MAINTENANCE_TYPES,
  REPEAT_MONTHS_MAX,
} from "@/services/modules/transport/maintenance/maintenance-constant";
import {
  buildMaintenanceInput,
  maintenanceToFormValues,
} from "@/services/modules/transport/maintenance/maintenance-helper";
import {
  createMaintenanceFormSchema,
  type MaintenanceFormValues,
} from "@/services/modules/transport/maintenance/maintenance.schema";
import { VEHICLE_STATUS_RETIRED } from "@/services/modules/transport/vehicles/vehicles-constant";
import { NO_PICK, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { useAllVehicles } from "./use-all-vehicles";
import { useWorkshops } from "./use-workshops";

export interface MaintenanceFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The job to edit; omitted to plan one. */
  record?: MaintenanceRecord;
}

/** Plans work on a vehicle, or edits work not yet finished. A job stays on its vehicle. The
 * workshop is offered only while inventory is on. Mounted only while open. */
export function MaintenanceFormDialog({ open, onOpenChange, record }: MaintenanceFormDialogProps) {
  const t = useTranslations("transport");
  const tInventory = useTranslations("inventory.assets");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const fleet = useAllVehicles();
  const workshops = useWorkshops();

  const schema = useMemo(
    () =>
      createMaintenanceFormSchema({
        vehicleRequired: t("maintenance.vehicleRequired"),
        dateInvalid: t("form.dateInvalid"),
        monthsInvalid: t("maintenance.repeatInvalid", { max: REPEAT_MONTHS_MAX }),
      }),
    [t],
  );
  const form = useForm<MaintenanceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: maintenanceToFormValues(record),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: MaintenanceFormValues) => {
      const input = buildMaintenanceInput(values, record);
      return record
        ? Services.vehicleMaintenance.updateMaintenance(record.id, input)
        : Services.vehicleMaintenance.createMaintenance({
            ...input,
            vehicle_id: values.vehicle_id,
          });
    },
    knownFields: () =>
      MAINTENANCE_ERROR_FIELDS.filter((field) => field !== "supplier_id" || workshops.isShown),
    onSuccess: () => {
      invalidate();
      toast.success(t("maintenance.saved"));
      onOpenChange(false);
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  const vehicles = record
    ? [{ id: record.vehicle_id, name: record.vehicle_registration_no }]
    : fleet.vehicles
        .filter((vehicle) => vehicle.status !== VEHICLE_STATUS_RETIRED)
        .map((vehicle) => ({ id: vehicle.id, name: vehicle.registration_no }));

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={
        record
          ? t("maintenance.editTitle", { name: record.vehicle_registration_no })
          : t("maintenance.add")
      }
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="vehicle_id"
          label={t("fields.vehicle")}
          placeholder={t("maintenance.chooseVehicle")}
          options={vehicles}
          disabled={record !== undefined || !fleet.isReady}
          description={
            record === undefined && !fleet.canRead ? t("allocate.needsVehicleKey") : undefined
          }
        />
        <FormSelectField
          form={form}
          name="maintenance_type"
          label={t("maintenance.type")}
          placeholder={t("maintenance.type")}
          options={MAINTENANCE_TYPES.map((id) => ({ id, name: t(MAINTENANCE_TYPE_KEYS[id]) }))}
        />
        <FormTextField
          form={form}
          name="scheduled_on"
          type="date"
          label={t("maintenance.scheduledOn")}
        />
        <FormTextField
          form={form}
          name="repeat_months"
          inputMode="numeric"
          label={t("maintenance.repeatMonths")}
          description={t("maintenance.repeatHint")}
        />
      </div>
      {!record && fleet.error && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(fleet.error, tErrors, t("vehicles.loadError"))}
        </Alert>
      )}
      {workshops.isShown && (
        <FormSelectField
          form={form}
          name="supplier_id"
          label={t("maintenance.workshop")}
          placeholder={t("maintenance.workshop")}
          options={withCurrentOption(
            workshops.options,
            record?.supplier_id,
            record?.supplier_name ?? null,
          )}
          emptyOption={{ value: NO_PICK, label: t("maintenance.noWorkshop") }}
          disabled={workshops.error !== null}
          description={
            workshops.truncatedAt === null
              ? undefined
              : tInventory("form.suppliersTruncated", { count: workshops.truncatedAt })
          }
        />
      )}
      {workshops.isShown && workshops.error && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(workshops.error, tErrors, t("maintenance.workshopsLoadError"))}
        </Alert>
      )}
      <FormField
        control={form.control}
        name="description"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("maintenance.description")}</FormLabel>
            <FormControl>
              <Textarea rows={3} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
