"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { StaffPicker, type PickedStaff } from "@/components/staff-picker";
import { StudentPicker, type PickedStudent } from "@/components/student-picker";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError, Services, type CertificateDocument } from "@/services";
import {
  manualFields,
  toDocumentCreateBody,
  toManualValues,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import {
  createCertificateDocumentSchema,
  type CertificateDocumentFormValues,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { TemplateField } from "./template-field";
import { TypedValueFields } from "./typed-value-fields";
import { useActiveTemplates } from "./use-document-queries";

export interface PrepareDialogProps {
  onClose: () => void;
  /** The new draft, to look over before it is sent. */
  onPrepared: (document: CertificateDocument) => void;
}

/**
 * Prepares one document: a template in use, the person it is about and the values the office
 * types, all checked here. The server reads the rest from the person's record, and names every
 * blank in it at once. Mounted only while open.
 */
export function PrepareDialog({ onClose, onPrepared }: PrepareDialogProps) {
  const t = useTranslations("certificates.documents.prepare");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const templates = useActiveTemplates();
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const [staff, setStaff] = useState<PickedStaff | null>(null);

  const schema = useMemo(
    () =>
      createCertificateDocumentSchema({ required: tCommon("requiredField") }, templates.data ?? []),
    [tCommon, templates.data],
  );
  const form = useForm<CertificateDocumentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      document_template_id: "",
      student_id: "",
      staff_id: "",
      purpose: "",
      manual: {},
    },
  });
  const templateId = useWatch({ control: form.control, name: "document_template_id" });
  const template = templates.data?.find((candidate) => candidate.id === templateId);
  const subject = template?.subject_type;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CertificateDocumentFormValues) =>
      Services.certificateDocuments.createDocument(toDocumentCreateBody(values, subject)),
    knownFields: [
      "document_template_id",
      "purpose",
      ...(subject === "student" ? ["student_id"] : []),
      ...(subject === "staff" ? ["staff_id"] : []),
      ...manualFields(template?.merge_fields).map((field) => field.name),
    ],
    describeError: (error) =>
      error instanceof ApiError && error.isNotFound ? t("personNotFound") : undefined,
    onSuccess: (document) => {
      invalidate();
      toast.success(t("done"));
      onPrepared(document);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
    >
      <TemplateField
        form={form}
        templates={templates}
        onPick={(picked) => {
          form.clearErrors();
          form.setValue("manual", toManualValues(picked.merge_fields));
        }}
      />
      {subject === "student" && (
        <FormField
          control={form.control}
          name="student_id"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("student")}</FormLabel>
              <StudentPicker
                value={student}
                onChange={(picked) => {
                  setStudent(picked);
                  field.onChange(picked?.id ?? "");
                }}
              />
              <FormMessage />
            </FormItem>
          )}
        />
      )}
      {subject === "staff" && (
        <FormField
          control={form.control}
          name="staff_id"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("staff")}</FormLabel>
              <StaffPicker
                value={staff}
                onChange={(picked) => {
                  setStaff(picked);
                  field.onChange(picked?.id ?? "");
                }}
              />
              <FormMessage />
            </FormItem>
          )}
        />
      )}
      {subject === "other" && <p className="text-sm text-muted-foreground">{t("aboutNobody")}</p>}
      {template && <TypedValueFields form={form} mergeFields={template.merge_fields} />}
    </FormDialogLayout>
  );
}
