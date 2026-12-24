"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription, Skeleton } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { PlainDialog } from "@/features/certificates/shared/plain-dialog";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { Services, type CertificateDocument, type CertificateTemplate } from "@/services";
import {
  isTypedField,
  manualFields,
  mergeFieldLabel,
  toManualValues,
  toTypedValuesBody,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import {
  certificateTypedValuesSchema,
  type CertificateTypedValues,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { TypedValueFields } from "./typed-value-fields";
import { useDocument, useDocumentTemplate } from "./use-document-queries";

/** Edits a draft's typed values, once the draft and its template are read. Mounted only while
 * open. */
export function EditDialog({ documentId, onClose }: { documentId: string; onClose: () => void }) {
  const t = useTranslations("certificates.documents");
  const tErrors = useTranslations("errors");
  const document = useDocument(documentId);
  const template = useDocumentTemplate(document.data?.document_template_id);

  // The form takes its values once, so it waits for the read made on opening.
  if (document.isFetchedAfterMount && document.data && template.data) {
    return <EditForm document={document.data} template={template.data} onClose={onClose} />;
  }
  const error = document.error ?? template.error;
  return (
    <PlainDialog title={t("edit.title")} onClose={onClose}>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>
            {resolveErrorMessage(error, tErrors, t("detail.loadError"))}
          </AlertDescription>
        </Alert>
      ) : (
        <Skeleton className="h-32 w-full" />
      )}
    </PlainDialog>
  );
}

function EditForm({
  document,
  template,
  onClose,
}: {
  document: CertificateDocument;
  template: CertificateTemplate;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const mergeFields = template.merge_fields;
  const inRecord = document.missing_fields.filter((key) => !isTypedField(key));

  const form = useForm<CertificateTypedValues>({
    resolver: zodResolver(certificateTypedValuesSchema),
    defaultValues: {
      purpose: document.purpose,
      manual: toManualValues(mergeFields, document.merge_data),
    },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CertificateTypedValues) =>
      Services.certificateDocuments.updateDocument(document.id, toTypedValuesBody(values)),
    knownFields: ["purpose", ...manualFields(mergeFields).map((field) => field.name)],
    onSuccess: () => {
      invalidate();
      toast.success(t("edit.done"));
      onClose();
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("edit.title")}
      description={t("edit.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      {inRecord.length > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>
            {t("missing.inRecord", {
              fields: inRecord.map((key) => mergeFieldLabel(key, mergeFields)).join(", "),
            })}
          </AlertDescription>
        </Alert>
      )}
      <TypedValueFields form={form} mergeFields={mergeFields} missing={document.missing_fields} />
    </FormDialogLayout>
  );
}
