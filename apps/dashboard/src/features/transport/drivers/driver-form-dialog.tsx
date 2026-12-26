"use client";

import { useId, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { StaffIdPicker } from "@/components/staff-id-picker";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import {
  ACTIVE_STATUS_KEYS,
  TRANSPORT_ROLE_KEYS,
} from "@/features/transport/shared/transport-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type DriverRecord } from "@/services";
import {
  DRIVER_ERROR_FIELDS,
  DRIVER_LICENCE_MAX,
  TRANSPORT_ACTIVE_STATUSES,
  TRANSPORT_ROLES,
} from "@/services/modules/transport/drivers/drivers-constant";
import {
  buildDriverInput,
  buildDriverUpdate,
  driverToFormValues,
} from "@/services/modules/transport/drivers/drivers-helper";
import {
  createDriverFormSchema,
  type DriverFormValues,
} from "@/services/modules/transport/drivers/drivers.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface DriverFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The record to edit; omitted to register a staff member. */
  record?: DriverRecord;
}

/** Registers a staff member as a driver, conductor or attendant, or edits the record. The staff
 * member never changes once registered. Mounted only while open. */
export function DriverFormDialog({ open, onOpenChange, record }: DriverFormDialogProps) {
  const t = useTranslations("transport");
  const staffLabelId = useId();
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createDriverFormSchema({
        staffRequired: t("form.staffRequired"),
        licenceRequired: t("form.licenceRequired"),
        dateInvalid: t("form.dateInvalid"),
      }),
    [t],
  );
  // What the form was filled from: an edit sends only what differs from it.
  const [initial] = useState(() => driverToFormValues(record));
  const form = useForm<DriverFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: DriverFormValues) =>
      record
        ? Services.drivers.updateDriver(record.id, buildDriverUpdate(values, initial))
        : Services.drivers.createDriver({
            staff_id: values.staff_id,
            ...buildDriverInput(values),
          }),
    // An edit has no staff input, so a refusal about the staff member is the form's own message.
    knownFields: DRIVER_ERROR_FIELDS.filter((field) => !record || field !== "staff_id"),
    onSuccess: () => {
      invalidate();
      toast.success(t("drivers.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("drivers.editTitle", { name: record.staff_name }) : t("drivers.add")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !form.formState.isDirty}
    >
      {!record && (
        <FormField
          control={form.control}
          name="staff_id"
          render={({ field }) => (
            <FormItem>
              <FormLabel id={staffLabelId}>{t("fields.staffName")}</FormLabel>
              <FormControl>
                <StaffIdPicker
                  value={field.value}
                  onChange={field.onChange}
                  aria-labelledby={staffLabelId}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="transport_role"
          label={t("fields.role")}
          placeholder={t("fields.role")}
          options={TRANSPORT_ROLES.map((id) => ({ id, name: t(TRANSPORT_ROLE_KEYS[id]) }))}
        />
        <FormSelectField
          form={form}
          name="status"
          label={t("fields.status")}
          placeholder={t("fields.status")}
          options={TRANSPORT_ACTIVE_STATUSES.map((id) => ({
            id,
            name: t(ACTIVE_STATUS_KEYS[id]),
          }))}
        />
        <FormTextField
          form={form}
          name="license_no"
          label={t("fields.licenceNo")}
          maxLength={DRIVER_LICENCE_MAX}
        />
        <FormTextField
          form={form}
          name="license_type"
          label={t("fields.licenceType")}
          maxLength={DRIVER_LICENCE_MAX}
        />
        <FormTextField
          form={form}
          name="license_expiry"
          type="date"
          label={t("fields.licenceExpiry")}
        />
        <FormTextField
          form={form}
          name="verification_date"
          type="date"
          label={t("fields.verificationDate")}
          description={t("drivers.verificationHint")}
        />
      </div>
    </FormDialogLayout>
  );
}
