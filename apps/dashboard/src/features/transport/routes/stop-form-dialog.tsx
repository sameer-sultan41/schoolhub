"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type RouteStopRecord } from "@/services";
import {
  LATITUDE_LIMIT,
  LONGITUDE_LIMIT,
  ROUTE_STOP_ERROR_FIELDS,
  ROUTE_STOP_NAME_MAX,
} from "@/services/modules/transport/route-stops/route-stops-constant";
import {
  buildRouteStopInput,
  buildRouteStopUpdate,
  routeStopToFormValues,
} from "@/services/modules/transport/route-stops/route-stops-helper";
import {
  createRouteStopFormSchema,
  type RouteStopFormValues,
} from "@/services/modules/transport/route-stops/route-stops.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface StopFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  routeId: string;
  /** The stop to edit; omitted to add one at the end of the route. */
  record?: RouteStopRecord;
}

/** Adds a stop, or edits one. Times out of order save as they are; the list then flags them.
 * Mounted only while open. */
export function StopFormDialog({ open, onOpenChange, routeId, record }: StopFormDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createRouteStopFormSchema({
        required: tCommon("requiredField"),
        amountInvalid: t("form.amountInvalid"),
        latitudeInvalid: t("form.coordinateInvalid", { limit: LATITUDE_LIMIT }),
        longitudeInvalid: t("form.coordinateInvalid", { limit: LONGITUDE_LIMIT }),
      }),
    [t, tCommon],
  );
  // What the form was filled from: an edit sends only what differs from it.
  const [initial] = useState(() => routeStopToFormValues(record));
  const form = useForm<RouteStopFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RouteStopFormValues) =>
      record
        ? Services.routeStops.updateRouteStop(
            routeId,
            record.id,
            buildRouteStopUpdate(values, initial),
          )
        : Services.routeStops.createRouteStop(routeId, buildRouteStopInput(values)),
    knownFields: ROUTE_STOP_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("stops.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("stops.editTitle") : t("stops.add")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !form.formState.isDirty}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("fields.stopName")}
        maxLength={ROUTE_STOP_NAME_MAX}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField form={form} name="pickup_time" type="time" label={t("fields.pickupTime")} />
        <FormTextField form={form} name="drop_time" type="time" label={t("fields.dropTime")} />
        <FormTextField
          form={form}
          name="latitude"
          label={t("fields.latitude")}
          inputMode="decimal"
        />
        <FormTextField
          form={form}
          name="longitude"
          label={t("fields.longitude")}
          inputMode="decimal"
        />
        <FormTextField
          form={form}
          name="fee_amount"
          label={t("fields.stopFee")}
          description={t("stops.feeHint")}
          inputMode="decimal"
        />
      </div>
    </FormDialogLayout>
  );
}
