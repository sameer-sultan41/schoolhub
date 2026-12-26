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
import { FormTextField } from "@/components/form-text-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { PART_MONTH_KEYS } from "@/features/transport/shared/transport-labels";
import {
  type SelectOption,
  withCurrentOption,
} from "@/features/transport/shared/with-current-option";
import { TRANSPORT_SETTINGS_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type TransportExpenseCategories, type TransportSettings } from "@/services";
import {
  TRANSPORT_EXPENSE_CATEGORIES_RESOURCE,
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
  createTransportSettingsSchema,
  type TransportSettingsFormValues,
} from "@/services/modules/transport/transport-settings/transport-settings.schema";
import { isoToMonth, NO_PICK, TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

const settingsQueryKey = () =>
  queryKeys.detail(TRANSPORT_QUERY_MODULE, TRANSPORT_SETTINGS_RESOURCE, TRANSPORT_SETTINGS_ID);

/** `/transport/settings`: how a part month is charged, whether assignments need approval, the fee
 * head and first month riders are billed for, and where maintenance costs are filed
 * (`GET/PATCH /transport-settings`). */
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

/** What finance offers, plus the saved pick once it is switched off; nothing before it is read, so
 * a pick is never called gone too early. */
const savedOptions = (
  offered: readonly SelectOption[] | undefined,
  savedId: string | null,
  goneLabel: string,
) => (offered ? withCurrentOption(offered, savedId, goneLabel) : []);

/** The category field's description: what it is for, or why there is nothing to choose. */
function expenseCategoryHintKey(offered: TransportExpenseCategories | undefined) {
  if (offered?.financeEnabled === false) return "settings.expenseCategoriesFinanceOff";
  if (offered?.categories.length === 0) return "settings.expenseCategoriesEmpty";
  return "settings.expenseCategoryHint";
}

/** Mounted once the settings are known. A refetch fills in the fields the user hasn't changed. */
function SettingsFormBody({ settings }: { settings: TransportSettings }) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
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
  const categories = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, TRANSPORT_EXPENSE_CATEGORIES_RESOURCE),
    queryFn: () => Services.transportSettings.fetchSettingsExpenseCategories(),
  });
  const filledWith = useMemo(() => transportSettingsToFormValues(settings), [settings]);
  const schema = useMemo(
    () => createTransportSettingsSchema({ monthInvalid: t("settings.billingStartInvalid") }),
    [t],
  );
  const form = useForm<TransportSettingsFormValues>({
    resolver: zodResolver(schema),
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
      invalidate();
      toast.success(t("settings.saved"));
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  const isLocked = !canUpdate || isPending;
  const billingStart = form.watch("billing_starts_on");
  const isBillingStartMoved =
    billingStart !== "" && billingStart !== isoToMonth(settings.billing_starts_on);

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
              options={savedOptions(feeHeads.data, settings.fee_head_id, t("settings.feeHeadGone"))}
              emptyOption={{ value: NO_PICK, label: t("settings.noFeeHead") }}
              description={t("settings.feeHeadHint")}
              disabled={isLocked || !feeHeads.data}
            />
            {feeHeads.isError && (
              <Alert variant="destructive" appearance="light">
                {resolveErrorMessage(feeHeads.error, tErrors, t("settings.feeHeadsLoadError"))}
              </Alert>
            )}
            <FormTextField
              form={form}
              name="billing_starts_on"
              type="month"
              label={t("settings.billingStart")}
              description={t("settings.billingStartHint")}
              disabled={isLocked}
            />
            {isBillingStartMoved && (
              <Alert variant="warning" appearance="light">
                {t("settings.billingStartMoved")}
              </Alert>
            )}
            <FormSelectField
              form={form}
              name="default_expense_category_id"
              label={t("settings.expenseCategory")}
              placeholder={t("settings.expenseCategory")}
              options={savedOptions(
                categories.data?.categories,
                settings.default_expense_category_id,
                t("settings.expenseCategoryGone"),
              )}
              emptyOption={{ value: NO_PICK, label: t("settings.noExpenseCategory") }}
              description={t(expenseCategoryHintKey(categories.data))}
              disabled={isLocked || !categories.data}
            />
            {categories.isError && (
              <Alert variant="destructive" appearance="light">
                {resolveErrorMessage(
                  categories.error,
                  tErrors,
                  t("settings.expenseCategoriesLoadError"),
                )}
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
