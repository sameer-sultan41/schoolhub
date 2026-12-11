"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { ENQUIRY_SOURCE_LABEL_KEY } from "@/features/admissions/admissions-labels";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useClasses } from "@/hooks/use-reference-data";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import { Services } from "@/services";
import {
  ENQUIRY_EMAIL_MAX,
  ENQUIRY_ERROR_FIELDS,
  ENQUIRY_NAME_MAX,
  ENQUIRY_PHONE_MAX,
  ENQUIRY_SOURCES,
} from "@/services/modules/admissions/enquiries/enquiries-constant";
import {
  buildEnquiryInput,
  defaultEnquiryCaptureValues,
} from "@/services/modules/admissions/enquiries/enquiries-helper";
import {
  createEnquiryCaptureSchema,
  type EnquiryCaptureValues,
} from "@/services/modules/admissions/enquiries/enquiries.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { EnquiryDuplicateDialog } from "./enquiry-duplicate-dialog";

/** The class Select's stand-in for "no class", which the form stores as `""`. */
const NO_CLASS = "__no_class__";

export interface EnquiryCaptureDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Quick capture at the front desk: the parent's name and phone, with the rest optional, and the
 * source a walk-in unless changed. The phone goes as typed; the API stores it in E.164. When the
 * API flags an open enquiry with the same phone or email (`meta.duplicate_of`), the dialog turns
 * into the duplicate notice instead of closing.
 *
 * Mounting contract: the toolbar mounts this only while open, so every open is a fresh form.
 */
export function EnquiryCaptureDialog({ open, onOpenChange }: EnquiryCaptureDialogProps) {
  const t = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const { data: currentUser } = useCurrentUser();
  const classesQuery = useClasses({ isActive: true });
  const [duplicate, setDuplicate] = useState<{ newId: string; duplicateOf: string } | null>(null);

  const sourceOptions = useMemo(
    () =>
      ENQUIRY_SOURCES.map((value) => ({
        id: value,
        name: enumLabel(t, ENQUIRY_SOURCE_LABEL_KEY, value),
      })),
    [t],
  );
  const schema = useMemo(() => createEnquiryCaptureSchema(messages), [messages]);
  const form = useForm<EnquiryCaptureValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultEnquiryCaptureValues(),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: EnquiryCaptureValues) =>
      Services.enquiries.createEnquiry(buildEnquiryInput(values)),
    knownFields: ENQUIRY_ERROR_FIELDS,
    onSuccess: ({ record, duplicateOf }) => {
      invalidateAdmissions();
      if (duplicateOf) {
        setDuplicate({ newId: record.id, duplicateOf });
        return;
      }
      toast.success(t("enquiries.capture.saved"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  if (duplicate) {
    return (
      <EnquiryDuplicateDialog
        onOpenChange={onOpenChange}
        newId={duplicate.newId}
        duplicateOf={duplicate.duplicateOf}
        canMerge={hasPermission(currentUser, "admissions.enquiry.update")}
      />
    );
  }

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("enquiries.capture.title")}
      description={t("enquiries.capture.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <FormTextField
        form={form}
        name="enquirer_name"
        label={t("enquiries.capture.enquirerName")}
        maxLength={ENQUIRY_NAME_MAX}
        autoComplete="name"
      />
      <FormTextField
        form={form}
        name="phone"
        type="tel"
        inputMode="tel"
        label={t("enquiries.capture.phone")}
        description={t("enquiries.capture.phoneHint")}
        maxLength={ENQUIRY_PHONE_MAX}
        autoComplete="tel"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="email"
          type="email"
          inputMode="email"
          label={t("enquiries.capture.email")}
          maxLength={ENQUIRY_EMAIL_MAX}
          autoComplete="email"
        />
        <FormSelectField
          form={form}
          name="source"
          label={t("enquiries.capture.source")}
          placeholder={t("enquiries.capture.source")}
          options={sourceOptions}
        />
        <FormTextField
          form={form}
          name="child_name"
          label={t("enquiries.capture.childName")}
          maxLength={ENQUIRY_NAME_MAX}
        />
        <FormSelectField
          form={form}
          name="class_id"
          label={t("enquiries.capture.class")}
          placeholder={classesQuery.isPending ? tCommon("loading") : t("enquiries.capture.noClass")}
          options={classesQuery.data ?? []}
          emptyOption={{ value: NO_CLASS, label: t("enquiries.capture.noClass") }}
        />
      </div>
      <FormField
        control={form.control}
        name="message"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("enquiries.capture.message")}</FormLabel>
            <FormControl>
              <Textarea rows={3} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
