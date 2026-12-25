"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { LIBRARY_SETTINGS_KEYS } from "@/features/library/library-permissions";
import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type LibrarySettingsRecord } from "@/services";
import {
  ACCESSION_PATTERN_EXAMPLE,
  LIBRARY_SETTING_FIELDS,
  LIBRARY_SETTINGS_ID,
  LIBRARY_SETTINGS_RESOURCE,
  NUMBER_PATTERN_TOKEN,
} from "@/services/modules/library/settings/library-settings-constant";
import {
  buildLibrarySettingsChanges,
  settingsToFormValues,
} from "@/services/modules/library/settings/library-settings-helper";
import {
  createLibrarySettingsFormSchema,
  type LibrarySettingsFormValues,
} from "@/services/modules/library/settings/library-settings.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { LibrarySettingsFields } from "./library-settings-fields";

const settingsQueryKey = () =>
  queryKeys.detail(LIBRARY_QUERY_MODULE, LIBRARY_SETTINGS_RESOURCE, LIBRARY_SETTINGS_ID);

/** `/library/settings`: the school's loan limits, fine policy, reminders and number patterns.
 * Read-only without `library.settings.update`. */
export function LibrarySettingsForm() {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useQuery({
    queryKey: settingsQueryKey(),
    queryFn: () => Services.librarySettings.fetchSettings(),
  });

  function body() {
    // Data first: a failed background refetch must not unmount a form being edited.
    if (query.data) {
      return (
        <SettingsFormBody
          settings={query.data}
          canUpdate={
            hasPermission(currentUser, LIBRARY_SETTINGS_KEYS.view) &&
            hasPermission(currentUser, LIBRARY_SETTINGS_KEYS.update)
          }
          permissionsKnown={currentUser !== undefined}
        />
      );
    }
    if (query.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("settings.loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("settings.title")} description={t("settings.summary")} />
      </Toolbar>
      {body()}
    </>
  );
}

interface SettingsFormBodyProps {
  settings: LibrarySettingsRecord;
  canUpdate: boolean;
  /** False while the viewer's permissions load: the form stays read-only, with no notice. */
  permissionsKnown: boolean;
}

/** Mounted once the settings are known, so the form always starts from them. */
function SettingsFormBody({ settings, canUpdate, permissionsKnown }: SettingsFormBodyProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  // What the form started from: a background refetch must not turn untouched fields into changes.
  const [opened, setOpened] = useState(settings);

  const schema = useMemo(
    () =>
      createLibrarySettingsFormSchema({
        wholeNumber: (bounds) => t("settings.validation.wholeNumber", bounds),
        rateInvalid: t("settings.validation.rate"),
        limitInvalid: t("settings.validation.limit"),
        remindersInvalid: t("settings.validation.reminders"),
        patternInvalid: t("settings.validation.pattern", {
          token: NUMBER_PATTERN_TOKEN,
          example: ACCESSION_PATTERN_EXAMPLE,
        }),
      }),
    [t],
  );
  const form = useForm<LibrarySettingsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: settingsToFormValues(settings),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LibrarySettingsFormValues) =>
      Services.librarySettings.updateSettings(buildLibrarySettingsChanges(values, opened)),
    knownFields: LIBRARY_SETTING_FIELDS,
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey(), saved);
      invalidate();
      setOpened(saved);
      form.reset(settingsToFormValues(saved));
      toast.success(t("settings.saved"));
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <Card>
      <CardContent className="p-6">
        <Form {...form}>
          <form noValidate onSubmit={handleSubmit} className="max-w-2xl space-y-8">
            {permissionsKnown && !canUpdate && (
              <Alert variant="info" appearance="light">
                {t("settings.readOnly")}
              </Alert>
            )}
            <LibrarySettingsFields form={form} settings={opened} canUpdate={canUpdate} />
            {formError && <Alert variant="destructive">{formError}</Alert>}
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
