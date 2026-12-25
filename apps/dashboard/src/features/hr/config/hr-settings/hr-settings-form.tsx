"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Alert, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type HrSettings } from "@/services";
import {
  HR_SETTINGS_ERROR_FIELDS,
  HR_SETTINGS_ID,
  HR_SETTINGS_QUERY_MODULE,
  HR_SETTINGS_RESOURCE,
  HR_SETTINGS_UPDATE,
  LEAVE_YEAR_BASES,
  MONTHS,
  SCHOOL_SETTINGS_UPDATE,
} from "@/services/modules/hr-settings/hr-settings-constant";
import {
  buildHrSettingsUpdate,
  hrSettingsToFormValues,
} from "@/services/modules/hr-settings/hr-settings-helper";
import {
  createHrSettingsSchema,
  type HrSettingsFormValues,
} from "@/services/modules/hr-settings/hr-settings.schema";
import { LEAVE_POLICIES_QUERY_MODULE } from "@/services/modules/leave-policies/leave-policies-constant";
import { FormChainField } from "@/features/hr/config/chain-editor/form-chain-field";

const settingsQueryKey = () =>
  queryKeys.detail(HR_SETTINGS_QUERY_MODULE, HR_SETTINGS_RESOURCE, HR_SETTINGS_ID);

/**
 * `/hr/settings`: the leave year rule, the school's default approval chain, escalation and
 * coverage (`GET/PATCH /hr-settings`). The leave year needs `school.settings.update` and is fixed
 * once balances exist (`leave_year_locked`); the rest takes either settings key.
 */
export function HrSettingsForm() {
  const t = useTranslations("hr.settings");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useQuery({
    queryKey: settingsQueryKey(),
    queryFn: () => Services.hrSettings.fetchHrSettings(),
  });

  function body() {
    // Data first: a failed background refetch must not unmount a form being edited.
    if (query.data) {
      return (
        <SettingsFormBody
          settings={query.data}
          canUpdate={hasAnyPermission(currentUser, [SCHOOL_SETTINGS_UPDATE, HR_SETTINGS_UPDATE])}
          canUpdateLeaveYear={hasPermission(currentUser, SCHOOL_SETTINGS_UPDATE)}
          permissionsKnown={currentUser !== undefined}
        />
      );
    }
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
        <Skeleton className="h-80 w-full" />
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

interface SettingsFormBodyProps {
  settings: HrSettings;
  /** Either settings key: the chain, escalation and coverage. */
  canUpdate: boolean;
  /** `school.settings.update`: the leave year rule too. */
  canUpdateLeaveYear: boolean;
  /** False while the viewer's permissions load: the form stays read-only, with no notice. */
  permissionsKnown: boolean;
}

/** Mounted once the settings are known, so the form always starts from them. */
function SettingsFormBody({
  settings,
  canUpdate,
  canUpdateLeaveYear,
  permissionsKnown,
}: SettingsFormBodyProps) {
  const t = useTranslations("hr.settings");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidatePolicies = useInvalidateModule(LEAVE_POLICIES_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createHrSettingsSchema({
        wholeNumber: t("escalationInvalid"),
        ratio: t("coverageInvalid"),
        chain: t("chainInvalid"),
      }),
    [t],
  );
  const form = useForm<HrSettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: hrSettingsToFormValues(settings),
  });
  const basis = useWatch({ control: form.control, name: "basis" });
  const useAnyApprover = useWatch({ control: form.control, name: "use_any_approver" });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: HrSettingsFormValues) =>
      Services.hrSettings.updateHrSettings(buildHrSettingsUpdate(values)),
    knownFields: HR_SETTINGS_ERROR_FIELDS,
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey(), saved);
      // Policies on the school default carry its chain as `effective_approval_chain`.
      invalidatePolicies();
      form.reset(hrSettingsToFormValues(saved));
      toast.success(t("saved"));
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const leaveYearDisabled = !canUpdateLeaveYear || settings.leave_year_locked;
  const basisOptions = LEAVE_YEAR_BASES.map((value) => ({
    id: value,
    name: t(`basis.${value}`),
  }));
  const monthOptions = MONTHS.map((month) => ({
    id: String(month),
    name: t(`months.${month}`),
  }));

  return (
    <Card>
      <CardContent className="p-6">
        <Form {...form}>
          <form noValidate onSubmit={handleSubmit} className="max-w-2xl space-y-6">
            {permissionsKnown && !canUpdate && (
              <Alert variant="info" appearance="light">
                {t("readOnly")}
              </Alert>
            )}
            {formError && <Alert variant="destructive">{formError}</Alert>}
            <fieldset className="space-y-4">
              <legend className="text-sm font-medium">{t("leaveYear")}</legend>
              {settings.leave_year_locked ? (
                <Alert variant="info" appearance="light">
                  {t("leaveYearLocked")}
                </Alert>
              ) : (
                permissionsKnown &&
                canUpdate &&
                !canUpdateLeaveYear && (
                  <Alert variant="info" appearance="light">
                    {t("leaveYearNeedsSchoolKey")}
                  </Alert>
                )
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormSelectField
                  form={form}
                  name="basis"
                  label={t("basisLabel")}
                  placeholder={t("basisLabel")}
                  options={basisOptions}
                  disabled={leaveYearDisabled}
                />
                {basis === "fiscal" && (
                  <FormSelectField
                    form={form}
                    name="start_month"
                    label={t("startMonth")}
                    placeholder={t("startMonth")}
                    options={monthOptions}
                    disabled={leaveYearDisabled}
                  />
                )}
              </div>
            </fieldset>
            <fieldset className="space-y-4">
              <legend className="text-sm font-medium">{t("chain")}</legend>
              <FormSwitchField
                form={form}
                name="use_any_approver"
                label={t("useAnyApprover")}
                description={t("useAnyApproverHint")}
                disabled={!canUpdate}
              />
              {!useAnyApprover && (
                <FormChainField
                  form={form}
                  name="default_leave_approval_chain"
                  label={t("chainSteps")}
                  disabled={!canUpdate}
                />
              )}
            </fieldset>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormTextField
                form={form}
                name="escalation_days"
                label={t("escalationDays")}
                description={t("escalationHint")}
                inputMode="numeric"
                disabled={!canUpdate}
              />
              <FormTextField
                form={form}
                name="coverage_min_ratio"
                label={t("coverageMinRatio")}
                description={t("coverageHint")}
                inputMode="decimal"
                disabled={!canUpdate}
              />
            </div>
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
