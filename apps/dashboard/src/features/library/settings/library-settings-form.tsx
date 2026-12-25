"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, Button, Card, CardContent, Form, Skeleton } from "@schoolhub/ui";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { LIBRARY_SETTINGS_KEYS } from "@/features/library/library-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type LibrarySettingsRecord } from "@/services";
import {
  ACCESSION_PATTERN_EXAMPLE,
  LIBRARY_SETTING_FIELDS,
  LIBRARY_SETTINGS_ID,
  LIBRARY_SETTINGS_RESOURCE,
  NUMBER_PATTERN_MAX,
  NUMBER_PATTERN_TOKEN,
  REMINDER_DAY_BOUNDS,
  REMINDERS_MAX,
} from "@/services/modules/library/settings/library-settings-constant";
import {
  buildLibrarySettingsChanges,
  settingsEditedSince,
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

/** Mounted once the settings are known. A refetch refills the form unless it has unsaved edits. */
function SettingsFormBody({ settings, canUpdate, permissionsKnown }: SettingsFormBodyProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  // `opened` is what the form starts from; `source` is the read it was last checked against.
  const [baseline, setBaseline] = useState({ opened: settings, source: settings });
  const { opened, source } = baseline;
  // What the last save sent, until the form has been refilled with its answer.
  const submittedRef = useRef<LibrarySettingsFormValues | null>(null);

  const schema = useMemo(
    () =>
      createLibrarySettingsFormSchema({
        wholeNumber: (bounds) => t("settings.validation.wholeNumber", bounds),
        rateInvalid: t("settings.validation.rate"),
        limitInvalid: t("settings.validation.limit"),
        remindersInvalid: t("settings.validation.reminders", {
          count: REMINDERS_MAX,
          ...REMINDER_DAY_BOUNDS,
        }),
        patternInvalid: t("settings.validation.pattern", {
          limit: NUMBER_PATTERN_MAX,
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
  const { isDirty } = form.formState;

  // With unsaved edits the old start stays, so a save sends only what was typed.
  if (!isDirty && settings !== source) setBaseline({ opened: settings, source: settings });

  // The fields stay editable during a save: disabling them would move the focus and lose a
  // keyboard or screen reader user's place. What was typed meanwhile is put back as unsaved.
  useEffect(() => {
    const submitted = submittedRef.current;
    submittedRef.current = null;
    const current = form.getValues();
    form.reset(settingsToFormValues(opened));
    if (!submitted) return;
    for (const field of settingsEditedSince(submitted, current)) {
      form.setValue(field, current[field], { shouldDirty: true });
    }
  }, [form, opened]);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LibrarySettingsFormValues) =>
      Services.librarySettings.updateSettings(buildLibrarySettingsChanges(values, opened)),
    knownFields: LIBRARY_SETTING_FIELDS,
    onSuccess: (saved, submitted) => {
      const hasLaterEdits = settingsEditedSince(submitted, form.getValues()).length > 0;
      submittedRef.current = submitted;
      queryClient.setQueryData(settingsQueryKey(), saved);
      invalidate();
      setBaseline({ opened: saved, source: settings });
      toast.success(t(hasLaterEdits ? "settings.savedWithLaterEdits" : "settings.saved"));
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
            <LibrarySettingsFields
              form={form}
              settings={{ ...opened, fine_fee_head_options: settings.fine_fee_head_options }}
              canUpdate={canUpdate}
            />
            {formError && <Alert variant="destructive">{formError}</Alert>}
            {canUpdate && (
              <Button
                type="submit"
                disabled={!isDirty}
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
