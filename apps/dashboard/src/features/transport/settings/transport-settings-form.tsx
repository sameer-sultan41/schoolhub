"use client";

import { useEffect, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { PART_MONTH_KEYS } from "@/features/transport/shared/transport-labels";
import { TRANSPORT_SETTINGS_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type TransportSettings } from "@/services";
import {
  TRANSPORT_FEE_HEADS_RESOURCE,
  TRANSPORT_PART_MONTHS,
  TRANSPORT_SETTINGS_ERROR_FIELDS,
  TRANSPORT_SETTINGS_ID,
  TRANSPORT_SETTINGS_RESOURCE,
} from "@/services/modules/transport/transport-settings/transport-settings-constant";
import {
  buildTransportSettingsUpdate,
  transportSettingsToFormValues,
} from "@/services/modules/transport/transport-settings/transport-settings-helper";
import {
  transportSettingsSchema,
  type TransportSettingsFormValues,
} from "@/services/modules/transport/transport-settings/transport-settings.schema";
import { NO_PICK, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

const settingsQueryKey = () =>
  queryKeys.detail(TRANSPORT_QUERY_MODULE, TRANSPORT_SETTINGS_RESOURCE, TRANSPORT_SETTINGS_ID);

/** `/transport/settings`: how a part month is charged, whether assignments need approval, and the
 * fee head riders are billed under (`GET/PATCH /transport-settings`). */
export function TransportSettingsForm() {
  const t = useTranslations("transport.settings");
  const tErrors = useTranslations("errors");
  const query = useQuery({
    queryKey: settingsQueryKey(),
    queryFn: () => Services.transportSettings.fetchTransportSettings(),
  });

  function body() {
    // Data first: a failed background refetch must not unmount a form being edited.
    if (query.data) return <SettingsFormBody settings={query.data} />;
    if (query.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      {body()}
    </>
  );
}

/** Mounted once the settings are known. A refetch fills in the fields the user hasn't changed. */
function SettingsFormBody({ settings }: { settings: TransportSettings }) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  // Read-only, with no notice, until the viewer's permissions are known.
  const permissionsKnown = currentUser !== undefined;
  const canUpdate = hasPermission(currentUser, TRANSPORT_SETTINGS_KEYS.update);
  const canUpdateApproval =
    canUpdate && hasPermission(currentUser, TRANSPORT_SETTINGS_KEYS.approval);

  const feeHeads = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, TRANSPORT_FEE_HEADS_RESOURCE),
    queryFn: () => Services.transportSettings.fetchTransportFeeHeads(),
  });
  const filledWith = useMemo(() => transportSettingsToFormValues(settings), [settings]);
  const form = useForm<TransportSettingsFormValues>({
    resolver: zodResolver(transportSettingsSchema),
    defaultValues: filledWith,
  });
  const { reset } = form;
  useEffect(() => {
    reset(filledWith, { keepDirtyValues: true });
  }, [reset, filledWith]);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: TransportSettingsFormValues) => {
      // A read that began before this save would put the old values back when it arrives.
      await queryClient.cancelQueries({ queryKey: settingsQueryKey() });
      return Services.transportSettings.updateTransportSettings(
        buildTransportSettingsUpdate(values, settings),
      );
    },
    knownFields: TRANSPORT_SETTINGS_ERROR_FIELDS,
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey(), saved);
      reset(transportSettingsToFormValues(saved));
      toast.success(t("settings.saved"));
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  const isLocked = !canUpdate || isPending;

  const heads = (feeHeads.data ?? []).map((head) => ({ id: head.id, name: head.name }));
  // Finance can switch off the chosen head later; the settings still name it.
  const savedHead = settings.fee_head_id;
  const isSavedHeadGone =
    savedHead !== null &&
    feeHeads.data !== undefined &&
    !heads.some((head) => head.id === savedHead);
  const feeHeadOptions = isSavedHeadGone
    ? [...heads, { id: savedHead, name: t("settings.feeHeadGone") }]
    : heads;

  return (
    <Card>
      <CardContent className="p-6">
        <Form {...form}>
          <form noValidate onSubmit={handleSubmit} className="max-w-2xl space-y-6">
            {permissionsKnown && !canUpdate && (
              <Alert variant="info" appearance="light">
                {t("settings.readOnly")}
              </Alert>
            )}
            {formError && <Alert variant="destructive">{formError}</Alert>}
            <FormSelectField
              form={form}
              name="part_month"
              label={t("settings.partMonth")}
              placeholder={t("settings.partMonth")}
              options={TRANSPORT_PART_MONTHS.map((id) => ({ id, name: t(PART_MONTH_KEYS[id]) }))}
              description={t("settings.partMonthHint")}
              disabled={isLocked}
            />
            <FormSelectField
              form={form}
              name="fee_head_id"
              label={t("settings.feeHead")}
              placeholder={t("settings.feeHead")}
              options={feeHeadOptions}
              emptyOption={{ value: NO_PICK, label: t("settings.noFeeHead") }}
              description={t("settings.feeHeadHint")}
              disabled={isLocked || !feeHeads.data}
            />
            {feeHeads.isError && (
              <Alert variant="destructive" appearance="light">
                {resolveErrorMessage(feeHeads.error, tErrors, t("settings.feeHeadsLoadError"))}
              </Alert>
            )}
            <FormSwitchField
              form={form}
              name="require_approval"
              label={t("settings.requireApproval")}
              description={
                permissionsKnown && canUpdate && !canUpdateApproval
                  ? t("settings.approvalNeedsSchoolKey")
                  : t("settings.requireApprovalHint")
              }
              disabled={!canUpdateApproval || isPending}
            />
            {canUpdate && (
              <Button
                type="submit"
                disabled={!form.formState.isDirty}
                isLoading={isPending}
                loadingLabel={tCommon("saving")}
              >
                {tCommon("save")}
              </Button>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
