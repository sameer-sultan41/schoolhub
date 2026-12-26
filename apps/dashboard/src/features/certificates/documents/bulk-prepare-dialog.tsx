"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { CERTIFICATE_BULK_TARGETS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { toManualValues } from "@/services/modules/certificate-documents/certificate-documents-helper";
import {
  createCertificateBulkSchema,
  type CertificateBulkFormValues,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import type { StartedBulkPrepare } from "./bulk-prepare-run";
import { BulkTargetFields } from "./bulk-target-fields";
import { TemplateField } from "./template-field";
import { TypedValueFields } from "./typed-value-fields";
import { useBulkPrepare } from "./use-bulk-prepare";
import { useActiveTemplates } from "./use-document-queries";

/**
 * Prepares a draft for everyone in a group, or for the people picked, in the background. Mounted
 * only while open.
 */
export function BulkPrepareDialog({
  onClose,
  onStarted,
}: {
  onClose: () => void;
  onStarted: (run: StartedBulkPrepare) => void;
}) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const tCommon = useTranslations("common");
  const templates = useActiveTemplates();

  const schema = useMemo(
    () => createCertificateBulkSchema({ required: tCommon("requiredField") }, templates.data ?? []),
    [tCommon, templates.data],
  );
  const form = useForm<CertificateBulkFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      document_template_id: "",
      target: "section_id",
      section_id: "",
      class_id: "",
      department_id: "",
      student_ids: [],
      staff_ids: [],
      purpose: "",
      manual: {},
    },
  });
  const templateId = useWatch({ control: form.control, name: "document_template_id" });
  const template = templates.data?.find((candidate) => candidate.id === templateId);
  const subject =
    template === undefined || template.subject_type === "other" ? null : template.subject_type;
  const { handleSubmit, formError, isPending } = useBulkPrepare(form, template, (jobId, values) => {
    onStarted({
      jobId,
      templateName: template?.name ?? "",
      subject: CERTIFICATE_BULK_TARGETS.staff.includes(values.target) ? "staff" : "student",
      names: new Map(
        [...values.student_ids, ...values.staff_ids].map(({ id, name }) => [id, name]),
      ),
    });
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
      submittingLabel={t("starting")}
      submitLabel={t("submit")}
    >
      <TemplateField
        form={form}
        templates={templates}
        accepts={(candidate) => candidate.subject_type !== "other"}
        onPick={(picked) => {
          form.clearErrors();
          form.setValue("manual", toManualValues(picked.merge_fields));
          const [firstTarget] = CERTIFICATE_BULK_TARGETS[picked.subject_type];
          if (picked.subject_type !== subject && firstTarget) form.setValue("target", firstTarget);
        }}
      />
      {template && subject && (
        <>
          <BulkTargetFields form={form} subject={subject} />
          <TypedValueFields form={form} mergeFields={template.merge_fields} />
        </>
      )}
    </FormDialogLayout>
  );
}
