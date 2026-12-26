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
import { ACTIVE_STATUS_KEYS, ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type RouteRecord } from "@/services";
import { TRANSPORT_ACTIVE_STATUSES } from "@/services/modules/transport/drivers/drivers-constant";
import {
  ROUTE_CODE_MAX,
  ROUTE_ERROR_FIELDS,
  ROUTE_NAME_MAX,
  ROUTE_SHIFTS,
} from "@/services/modules/transport/routes/routes-constant";
import {
  buildRouteInput,
  buildRouteUpdate,
  routeToFormValues,
} from "@/services/modules/transport/routes/routes-helper";
import {
  createRouteFormSchema,
  type RouteFormValues,
} from "@/services/modules/transport/routes/routes.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface RouteFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The route to edit; omitted to add one. */
  record?: RouteRecord;
}

/** Adds a route, or edits its details. Its vehicle and crew are set by the allocate dialog, and
 * its stops on its own page. Mounted only while open. */
export function RouteFormDialog({ open, onOpenChange, record }: RouteFormDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createRouteFormSchema({
        required: tCommon("requiredField"),
        amountInvalid: t("form.amountInvalid"),
      }),
    [t, tCommon],
  );
  // What the form was filled from: an edit sends only what differs from it.
  const [initial] = useState(() => routeToFormValues(record));
  const form = useForm<RouteFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RouteFormValues) =>
      record
        ? Services.transportRoutes.updateRoute(record.id, buildRouteUpdate(values, initial))
        : Services.transportRoutes.createRoute(buildRouteInput(values)),
    knownFields: ROUTE_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("routes.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("routes.editTitle") : t("routes.add")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !form.formState.isDirty}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="name"
          label={t("fields.routeName")}
          maxLength={ROUTE_NAME_MAX}
        />
        <FormTextField
          form={form}
          name="code"
          label={t("fields.code")}
          maxLength={ROUTE_CODE_MAX}
        />
        <FormSelectField
          form={form}
          name="shift"
          label={t("fields.shift")}
          placeholder={t("fields.shift")}
          options={ROUTE_SHIFTS.map((id) => ({ id, name: t(ROUTE_SHIFT_KEYS[id]) }))}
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
        <CampusField form={form} name="campus_id" savedCampusId={record?.campus_id} />
        <FormTextField
          form={form}
          name="default_fee_amount"
          label={t("fields.defaultFee")}
          description={t("routes.defaultFeeHint")}
          inputMode="decimal"
        />
      </div>
    </FormDialogLayout>
  );
}
