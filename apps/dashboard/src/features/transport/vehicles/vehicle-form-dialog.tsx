"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { CampusField } from "@/features/transport/shared/campus-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import {
  VEHICLE_OWNERSHIP_KEYS,
  VEHICLE_TYPE_KEYS,
} from "@/features/transport/shared/transport-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type VehicleRecord } from "@/services";
import {
  VEHICLE_CAPACITY_MAX,
  VEHICLE_ERROR_FIELDS,
  VEHICLE_MAKE_MODEL_MAX,
  VEHICLE_OWNERSHIPS,
  VEHICLE_REGISTRATION_MAX,
  VEHICLE_TYPES,
} from "@/services/modules/transport/vehicles/vehicles-constant";
import {
  buildVehicleInput,
  buildVehicleUpdate,
  vehicleToFormValues,
} from "@/services/modules/transport/vehicles/vehicles-helper";
import {
  createVehicleFormSchema,
  type VehicleFormValues,
} from "@/services/modules/transport/vehicles/vehicles.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { VehicleDocumentField } from "./vehicle-document-field";

export interface VehicleFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The vehicle to edit; omitted to add one. */
  record?: VehicleRecord;
}

/**
 * Adds a vehicle, or edits one. A campus-scoped manager's write to a shared vehicle is refused
 * with the server's own reason. Mounted only while open, so every open is a fresh form.
 */
export function VehicleFormDialog({ open, onOpenChange, record }: VehicleFormDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const [registrationUploading, setRegistrationUploading] = useState(false);
  const [insuranceUploading, setInsuranceUploading] = useState(false);

  const schema = useMemo(
    () =>
      createVehicleFormSchema({
        required: tCommon("requiredField"),
        capacityInvalid: t("form.capacityInvalid", { max: VEHICLE_CAPACITY_MAX }),
        dateInvalid: t("form.dateInvalid"),
      }),
    [t, tCommon],
  );
  // What the form was filled from: an edit sends only what differs from it.
  const [initial] = useState(() => vehicleToFormValues(record));
  const form = useForm<VehicleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: VehicleFormValues) =>
      record
        ? Services.vehicles.updateVehicle(record.id, buildVehicleUpdate(values, initial))
        : Services.vehicles.createVehicle(buildVehicleInput(values)),
    knownFields: VEHICLE_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("vehicles.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("vehicles.editTitle") : t("vehicles.add")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={
        registrationUploading ||
        insuranceUploading ||
        (record !== undefined && !form.formState.isDirty)
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="registration_no"
          label={t("fields.registration")}
          maxLength={VEHICLE_REGISTRATION_MAX}
        />
        <FormTextField
          form={form}
          name="capacity"
          label={t("fields.capacity")}
          inputMode="numeric"
        />
        <FormSelectField
          form={form}
          name="vehicle_type"
          label={t("fields.vehicleType")}
          placeholder={t("fields.vehicleType")}
          options={VEHICLE_TYPES.map((id) => ({ id, name: t(VEHICLE_TYPE_KEYS[id]) }))}
        />
        <FormTextField
          form={form}
          name="make_model"
          label={t("fields.makeModel")}
          maxLength={VEHICLE_MAKE_MODEL_MAX}
        />
        <FormSelectField
          form={form}
          name="ownership"
          label={t("fields.ownership")}
          placeholder={t("fields.ownership")}
          options={VEHICLE_OWNERSHIPS.map((id) => ({ id, name: t(VEHICLE_OWNERSHIP_KEYS[id]) }))}
        />
        <CampusField form={form} name="campus_id" savedCampusId={record?.campus_id} />
        <FormTextField
          form={form}
          name="insurance_expiry"
          type="date"
          label={t("fields.insuranceExpiry")}
        />
        <FormTextField
          form={form}
          name="fitness_expiry"
          type="date"
          label={t("fields.fitnessExpiry")}
        />
      </div>
      <VehicleDocumentField
        form={form}
        name="registration_file_id"
        label={t("vehicles.documents.registrationLabel")}
        onUploadingChange={setRegistrationUploading}
      />
      <VehicleDocumentField
        form={form}
        name="insurance_file_id"
        label={t("vehicles.documents.insuranceLabel")}
        onUploadingChange={setInsuranceUploading}
      />
    </FormDialogLayout>
  );
}
