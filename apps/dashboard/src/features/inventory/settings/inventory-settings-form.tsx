"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { Services, type InventorySettings } from "@/services";
import {
  NUMBER_PATTERN_MAX,
  TIER_ROLES_MAX,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import {
  buildSettingsChanges,
  hasSameTiers,
  settingsErrorFields,
  settingsToFormValues,
  withReadableRoleErrors,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-helper";
import {
  createInventorySettingsFormSchema,
  type InventorySettingsFormValues,
} from "@/services/modules/inventory/inventory-settings/inventory-settings.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ApprovalTiersField } from "./approval-tiers-field";
import { ExpenseCategoryField } from "./expense-category-field";
import { settingsQueryKey, useInventorySettings } from "./use-inventory-settings";

/** `/inventory/settings`: numbering, purchase order approval, stock requests and the default
 * expense category (`GET/PATCH /inventory/settings`). */
export function InventorySettingsForm() {
  const t = useTranslations("inventory.settings");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useInventorySettings();

  function body() {
    // Data first: a failed background refetch must not unmount a form being edited.
    if (query.data) {
      return (
        <SettingsFormBody
          settings={query.data}
          canUpdate={hasPermission(currentUser, "inventory.setting.update")}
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
        <Skeleton className="h-96 w-full" />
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
  settings: InventorySettings;
  canUpdate: boolean;
  /** False while the viewer's permissions load: the form stays read-only, with no notice. */
  permissionsKnown: boolean;
}

/** Mounted once the settings are known, so the form always starts from them. */
function SettingsFormBody({
  settings: loadedSettings,
  canUpdate,
  permissionsKnown,
}: SettingsFormBodyProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  // Read here too, so a save's answer arrives in the same render as the reset that follows it.
  const settings = useInventorySettings().data ?? loadedSettings;
  // What the form started from. It follows a refetch only while the form is untouched: past that,
  // another user's change would look like an edit made here, and saving would undo it.
  const [baseline, setBaseline] = useState(settings);

  const schema = useMemo(
    () =>
      createInventorySettingsFormSchema({
        required: tCommon("requiredField"),
        tooLong: t("form.tooLong"),
        sequenceMissing: t("settings.numbering.sequenceMissing", { seq: "{seq}" }),
        amountInvalid: t("form.amountInvalid"),
        notAscending: t("settings.tiers.notAscending"),
        belowAutoApprove: t("settings.tiers.belowAutoApprove"),
        rolesRequired: t("settings.tiers.rolesRequired"),
        tooManyRoles: t("settings.tiers.tooManyRoles", { max: TIER_ROLES_MAX }),
      }),
    [t, tCommon],
  );
  const form = useForm<InventorySettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: settingsToFormValues(baseline),
  });
  useFreshForm({ form, record: settings, toValues: settingsToFormValues });
  const { isDirty } = form.formState;
  if (!isDirty && baseline !== settings) setBaseline(settings);
  // The tiers are saved as one list, so an edit of the old one would undo the new one.
  const areTiersOutdated = isDirty && !hasSameTiers(baseline, settings);

  /** Takes the tiers saved since the form was opened, and keeps every other edit made here. */
  function loadSavedTiers() {
    const { po_approval_tiers, po_approval_tiers_malformed } = settings;
    const next = { ...baseline, po_approval_tiers, po_approval_tiers_malformed };
    const started = settingsToFormValues(next);
    const edited = {
      ...form.getValues(),
      po_approval_tiers: started.po_approval_tiers,
      drop_malformed_tiers: false,
    };
    setBaseline(next);
    form.reset(started);
    form.reset(edited, { keepDefaultValues: true });
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: InventorySettingsFormValues) => {
      try {
        return await Services.inventorySettings.updateSettings(
          buildSettingsChanges(values, baseline),
        );
      } catch (error) {
        throw withReadableRoleErrors(error, t("settings.tiers.roleRefused"));
      }
    },
    // Read at error time: a tier can be added or removed between submit and the response.
    knownFields: () => settingsErrorFields(form.getValues("po_approval_tiers").length),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey(), saved);
      invalidateInventory();
      form.reset(settingsToFormValues(saved));
      toast.success(t("settings.saved"));
    },
    // A refused role may have been deleted since the list was read: reading it again marks it.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  const patternHint = t("settings.numbering.hint", {
    year: "{year}",
    seq: "{seq}",
    padded: "{seq:05d}",
  });

  return (
    <Card>
      <CardContent className="p-4 sm:p-6">
        <Form {...form}>
          <form noValidate onSubmit={handleSubmit} className="max-w-3xl space-y-8">
            {permissionsKnown && !canUpdate && (
              <Alert variant="info" appearance="light">
                {t("settings.readOnly")}
              </Alert>
            )}
            {formError && <Alert variant="destructive">{formError}</Alert>}
            <section className="space-y-4">
              <h2 className="text-base font-semibold">{t("settings.numbering.title")}</h2>
              <p className="text-sm text-muted-foreground">{patternHint}</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormTextField
                  form={form}
                  name="asset_tag_pattern"
                  label={t("settings.numbering.assetTag")}
                  maxLength={NUMBER_PATTERN_MAX}
                  disabled={!canUpdate}
                />
                <FormTextField
                  form={form}
                  name="po_no_pattern"
                  label={t("settings.numbering.poNo")}
                  maxLength={NUMBER_PATTERN_MAX}
                  disabled={!canUpdate}
                />
              </div>
            </section>
            <section className="space-y-4">
              <h2 className="text-base font-semibold">{t("settings.approval.title")}</h2>
              <FormTextField
                form={form}
                name="po_auto_approve_limit"
                label={t("settings.approval.autoLimit")}
                description={t("settings.approval.autoLimitHint")}
                inputMode="decimal"
                disabled={!canUpdate}
                deps="po_approval_tiers"
              />
              <ApprovalTiersField
                form={form}
                canUpdate={canUpdate}
                isMalformed={baseline.po_approval_tiers_malformed}
                onLoadSaved={areTiersOutdated ? loadSavedTiers : undefined}
              />
            </section>
            <section className="space-y-4">
              <h2 className="text-base font-semibold">{t("settings.other.title")}</h2>
              <FormSwitchField
                form={form}
                name="stock_requests_need_approval"
                label={t("settings.other.stockRequests")}
                description={t("settings.other.stockRequestsHint")}
                disabled={!canUpdate}
              />
              <ExpenseCategoryField
                form={form}
                savedId={baseline.default_expense_category_id}
                disabled={!canUpdate}
              />
            </section>
            {canUpdate && (
              <Button
                type="submit"
                disabled={!isDirty || areTiersOutdated}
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
