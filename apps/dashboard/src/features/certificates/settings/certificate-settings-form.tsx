"use client";

import { useEffect, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { AuthenticatedUser } from "@schoolhub/types";
import { Alert, AlertDescription, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FormChainField } from "@/components/chain-editor/form-chain-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { LoadErrorCard } from "@/components/load-error-card";
import { useChainRoles } from "@/features/certificates/shared/use-chain-roles";
import { SCHOOL_SETTINGS_UPDATE } from "@/features/school/school-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type CertificateSettings } from "@/services";
import {
  CERTIFICATE_SETTINGS_ERROR_FIELDS,
  CERTIFICATE_SETTINGS_ID,
  CERTIFICATE_SETTINGS_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import {
  buildSettingsUpdate,
  foldNestedFieldErrors,
  settingsToFormValues,
} from "@/services/modules/certificates/certificates-helper";
import {
  createCertificateSettingsSchema,
  type CertificateSettingsFormValues,
} from "@/services/modules/certificates/certificates.schema";
import { useChainChangedElsewhere } from "./use-chain-changed-elsewhere";

const settingsQueryKey = queryKeys.detail(
  CERTIFICATES_QUERY_MODULE,
  CERTIFICATE_SETTINGS_RESOURCE,
  CERTIFICATE_SETTINGS_ID,
);

/**
 * `/certificates/settings`: the approval chain used by every template without its own, and whether
 * a transfer certificate waits for clear dues (`GET/PATCH /certificate-settings`).
 */
export function CertificateSettingsForm() {
  const t = useTranslations("certificates.settings");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useQuery({
    queryKey: settingsQueryKey,
    queryFn: Services.certificates.fetchCertificateSettings,
  });

  function body() {
    // Data first: a failed background refetch must not unmount a form being edited.
    if (query.data) return <SettingsFormBody settings={query.data} currentUser={currentUser} />;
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
  settings: CertificateSettings;
  /** Undefined while the viewer loads: the form stays read-only, with no notice. */
  currentUser: AuthenticatedUser | undefined;
}

/** Mounted once the settings are known. A refetch fills in the fields the user hasn't changed. */
function SettingsFormBody({ settings, currentUser }: SettingsFormBodyProps) {
  const t = useTranslations("certificates.settings");
  const tTemplates = useTranslations("certificates.templates");
  const tChain = useTranslations("approvalChain");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const canUpdate = hasPermission(currentUser, SCHOOL_SETTINGS_UPDATE);
  const chainRoles = useChainRoles(currentUser);

  const schema = useMemo(
    () =>
      createCertificateSettingsSchema({
        chain: (problem) =>
          problem === "reportsToNotAllowed"
            ? tChain("reportsToNotAllowed")
            : tTemplates("validation.chain"),
      }),
    [tTemplates, tChain],
  );
  const filledWith = useMemo(() => settingsToFormValues(settings), [settings]);
  const form = useForm<CertificateSettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: filledWith,
  });
  const { reset } = form;
  useEffect(() => {
    reset(filledWith, { keepDirtyValues: true });
  }, [reset, filledWith]);
  const isChainChangedElsewhere = useChainChangedElsewhere(form, filledWith.default_approval_chain);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: CertificateSettingsFormValues) => {
      // A read that began before this save would put the old values back when it arrives.
      await queryClient.cancelQueries({ queryKey: settingsQueryKey });
      try {
        return await Services.certificates.updateCertificateSettings(
          buildSettingsUpdate(values, filledWith),
        );
      } catch (error) {
        throw foldNestedFieldErrors(error);
      }
    },
    knownFields: CERTIFICATE_SETTINGS_ERROR_FIELDS,
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey, saved);
      reset(settingsToFormValues(saved));
      toast.success(t("saved"));
    },
    fallbackMessage: tCommon("submitFailed"),
  });
  const isLocked = !canUpdate || isPending;

  return (
    <Card>
      <CardContent className="p-6">
        <Form {...form}>
          <form noValidate onSubmit={handleSubmit} className="max-w-2xl space-y-6">
            {currentUser && !canUpdate && (
              <Alert variant="info" appearance="light">
                {t("readOnly")}
              </Alert>
            )}
            {formError && <Alert variant="destructive">{formError}</Alert>}
            {isChainChangedElsewhere && !isPending && (
              <Alert variant="warning" appearance="light">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  {t("changedElsewhere.notice")}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      form.resetField("default_approval_chain");
                    }}
                  >
                    {t("changedElsewhere.load")}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <FormChainField
                form={form}
                name="default_approval_chain"
                label={t("chain")}
                allowReportsTo={false}
                disabled={isLocked}
                {...chainRoles}
              />
              <p className="text-sm text-muted-foreground">{t("chainHint")}</p>
            </div>
            <FormSwitchField
              form={form}
              name="tc_requires_clear_dues"
              label={t("clearDues")}
              description={t("clearDuesHint")}
              disabled={isLocked}
            />
            {canUpdate && (
              <Button
                type="submit"
                variant="primary"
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
