"use client";

import { useMemo, useRef } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { NOTIFICATION_CHANNEL_LABEL_KEY } from "@/features/communication/communication-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services, type PlatformTemplate, type TemplateOverrideRecord } from "@/services";
import {
  NOTIFICATION_TEMPLATES_QUERY_MODULE,
  TEMPLATE_LOCALE,
  TEMPLATE_NAME_MAX,
  TEMPLATE_SUBJECT_MAX,
} from "@/services/modules/notification-templates/notification-templates-constant";
import { isSubjectless } from "@/services/modules/notification-templates/notification-templates-helper";

import { SmsCounter } from "./sms-counter";
import {
  TEMPLATE_EDITOR_FIELDS,
  createTemplateEditorSchema,
  editorDefaults,
  editorToInput,
  undeclaredVariablesOnBody,
  type TemplateEditorValues,
} from "./template-editor-schema";
import { TemplateVariables } from "./template-variables";

export interface TemplateEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform: PlatformTemplate;
  /** The override to edit; `null` to create one from the platform text. */
  override: TemplateOverrideRecord | null;
}

/**
 * Creates or edits the tenant's `en` override of one platform template. `code`, `channel` and
 * `locale` are fixed (the server refuses a change). Switching `is_active` off keeps the text and
 * sends the platform default instead. The preview runs on the saved text, so it is offered after
 * saving (G14).
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function TemplateEditorDialog({
  open,
  onOpenChange,
  platform,
  override,
}: TemplateEditorDialogProps) {
  const t = useTranslations("communication.templates.editor");
  const tCommon = useTranslations("common");
  const tCommunication = useTranslations("communication");
  const invalidate = useInvalidateModule(NOTIFICATION_TEMPLATES_QUERY_MODULE);
  const subjectless = isSubjectless(platform.channel);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const schema = useMemo(
    () =>
      createTemplateEditorSchema(platform, {
        required: tCommon("requiredField"),
        nameTooLong: t("nameTooLong", { max: TEMPLATE_NAME_MAX }),
        subjectTooLong: t("subjectTooLong", { max: TEMPLATE_SUBJECT_MAX }),
        undeclared: (names) => t("undeclared", { names }),
      }),
    [platform, t, tCommon],
  );
  const form = useForm<TemplateEditorValues>({
    resolver: zodResolver(schema),
    defaultValues: editorDefaults(platform, override),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: TemplateEditorValues) => {
      const input = editorToInput(platform, values);
      try {
        return override
          ? await Services.notificationTemplates.updateTemplateOverride(override.id, input)
          : await Services.notificationTemplates.createTemplateOverride({
              code: platform.code,
              channel: platform.channel,
              locale: TEMPLATE_LOCALE,
              ...input,
            });
      } catch (error) {
        throw undeclaredVariablesOnBody(error, (names) => t("undeclared", { names }));
      }
    },
    knownFields: TEMPLATE_EDITOR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const insert = (token: string) => {
    const current = form.getValues("body");
    const element = bodyRef.current;
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    form.setValue("body", `${current.slice(0, start)}${token}${current.slice(end)}`, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    element?.focus();
  };
  const body = form.watch("body");

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={override ? t("editTitle") : t("createTitle")}
      description={t("intro", {
        code: platform.code,
        channel: enumLabel(tCommunication, NOTIFICATION_CHANNEL_LABEL_KEY, platform.channel),
      })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <p className="text-xs text-muted-foreground">{t("localeNote")}</p>
      <FormTextField form={form} name="name" label={t("name")} maxLength={TEMPLATE_NAME_MAX} />
      {!subjectless && (
        <FormTextField
          form={form}
          name="subject"
          label={t("subject")}
          maxLength={TEMPLATE_SUBJECT_MAX}
        />
      )}
      <FormField
        control={form.control}
        name="body"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("body")}</FormLabel>
            <FormControl>
              <Textarea
                rows={6}
                {...field}
                ref={(element) => {
                  field.ref(element);
                  bodyRef.current = element;
                }}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {platform.channel === "sms" && <SmsCounter text={body} />}
      <TemplateVariables variables={platform.variables} onInsert={insert} />
      <FormSwitchField
        form={form}
        name="is_active"
        label={t("isActive")}
        description={t("isActiveHint")}
      />
    </FormDialogLayout>
  );
}
