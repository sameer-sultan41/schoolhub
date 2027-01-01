"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { ROUTE_WARNING_KEYS } from "@/features/transport/shared/transport-labels";
import {
  type SelectOption,
  withCurrentOption,
} from "@/features/transport/shared/with-current-option";
import { DRIVER_KEYS, VEHICLE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type DriverRecord, type RouteRecord } from "@/services";
import {
  DRIVERS_OPTIONS_RESOURCE,
  TRANSPORT_ROLE_DRIVER,
} from "@/services/modules/transport/drivers/drivers-constant";
import { ALLOCATE_ERROR_FIELDS } from "@/services/modules/transport/routes/routes-constant";
import {
  buildAllocateInput,
  routeToAllocateValues,
} from "@/services/modules/transport/routes/routes-helper";
import {
  allocateRouteSchema,
  type AllocateRouteFormValues,
} from "@/services/modules/transport/routes/routes.schema";
import { VEHICLES_OPTIONS_RESOURCE } from "@/services/modules/transport/vehicles/vehicles-constant";
import { NO_PICK, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

const personOption = (driver: DriverRecord): SelectOption => ({
  id: driver.id,
  name: `${driver.staff_name} (${driver.employee_number})`,
});

export interface AllocateRouteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  route: RouteRecord;
}

/**
 * Sets a route's vehicle, driver and attendant. Only the slots that changed are sent, and the
 * server's refusal (on leave, licence expired, same person twice) shows under the slot it names.
 * A vehicle with expired papers is saved, and the warning says so.
 * Mounted only while open.
 */
export function AllocateRouteDialog({ open, onOpenChange, route }: AllocateRouteDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const { data: currentUser } = useCurrentUser();
  const canPickVehicle = hasPermission(currentUser, VEHICLE_KEYS.view);
  const canPickPeople = hasPermission(currentUser, DRIVER_KEYS.view);
  // The route as the dialog opened on it: a background refetch must not turn a slot nobody
  // touched into a change.
  const [baseline] = useState(route);

  const vehicles = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, VEHICLES_OPTIONS_RESOURCE),
    queryFn: () => Services.vehicles.fetchActiveVehicles(),
    enabled: canPickVehicle,
  });
  const people = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, DRIVERS_OPTIONS_RESOURCE),
    queryFn: () => Services.drivers.fetchActiveDrivers(),
    enabled: canPickPeople,
  });
  const loadError = vehicles.error ?? people.error;

  const form = useForm<AllocateRouteFormValues>({
    resolver: zodResolver(allocateRouteSchema),
    defaultValues: routeToAllocateValues(baseline),
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AllocateRouteFormValues) =>
      Services.transportRoutes.allocateRoute(baseline.id, buildAllocateInput(values, baseline)),
    knownFields: ALLOCATE_ERROR_FIELDS,
    onSuccess: (saved) => {
      invalidate();
      toast.success(t("allocate.saved"));
      for (const warning of saved.warnings) {
        toast.warning(enumLabel(t, ROUTE_WARNING_KEYS, warning));
      }
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  const vehicleOptions = withCurrentOption(
    (vehicles.data ?? []).map((vehicle) => ({
      id: vehicle.id,
      name: t("allocate.vehicleOption", {
        registration: vehicle.registration_no,
        count: vehicle.capacity,
      }),
    })),
    baseline.vehicle_id,
    baseline.vehicle_registration_no,
  );
  const driverOptions = withCurrentOption(
    (people.data ?? [])
      .filter((person) => person.transport_role === TRANSPORT_ROLE_DRIVER)
      .map(personOption),
    baseline.driver_id,
    baseline.driver_name,
  );
  const attendantOptions = withCurrentOption(
    (people.data ?? []).map(personOption),
    baseline.attendant_id,
    baseline.attendant_name,
  );
  const emptyOption = { value: NO_PICK, label: t("allocate.none") };

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("allocate.title", { name: baseline.name })}
      description={t("allocate.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={!form.formState.isDirty}
    >
      {loadError && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(loadError, tErrors, t("allocate.loadError"))}
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="vehicle_id"
        label={t("fields.vehicle")}
        placeholder={t("fields.vehicle")}
        options={vehicleOptions}
        emptyOption={emptyOption}
        disabled={!vehicles.data}
        description={canPickVehicle ? undefined : t("allocate.needsVehicleKey")}
      />
      <FormSelectField
        form={form}
        name="driver_id"
        label={t("fields.driver")}
        placeholder={t("fields.driver")}
        options={driverOptions}
        emptyOption={emptyOption}
        disabled={!people.data}
        description={canPickPeople ? undefined : t("allocate.needsDriverKey")}
      />
      <FormSelectField
        form={form}
        name="attendant_id"
        label={t("fields.attendant")}
        placeholder={t("fields.attendant")}
        options={attendantOptions}
        emptyOption={emptyOption}
        disabled={!people.data}
      />
    </FormDialogLayout>
  );
}
