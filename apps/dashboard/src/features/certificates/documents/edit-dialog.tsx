"use client";

import { useCallback, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription, Skeleton } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { ChangedElsewhereNotice } from "@/components/changed-elsewhere-notice";
import { PlainDialog } from "@/features/certificates/shared/plain-dialog";
import { useChangedElsewhere } from "@/hooks/use-changed-elsewhere";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { Services, type CertificateDocument, type CertificateTemplate } from "@/services";
import {
  isTypedField,
  manualFields,
  mergeFieldLabel,
  toDocumentUpdateBody,
  toManualValues,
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
  const [isOpened, setIsOpened] = useState(false);

  // A cached draft may be out of date, so the form waits for the read made on opening to succeed.
  // Once open it stays, so a later read that fails takes nothing typed.
  if (!isOpened && document.isFetchedAfterMount && document.isSuccess) setIsOpened(true);

  if (isOpened && document.data && template.data) {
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

function toTypedValues(
  document: CertificateDocument,
  mergeFields: CertificateTemplate["merge_fields"],
): CertificateTypedValues {
  return {
    purpose: document.purpose,
    manual: toManualValues(mergeFields, document.merge_data),
  };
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
  const tChanged = useTranslations("certificates.changedElsewhere");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const mergeFields = template.merge_fields;
  const inRecord = document.missing_fields.filter((key) => !isTypedField(key));

  const form = useForm<CertificateTypedValues>({
    resolver: zodResolver(certificateTypedValuesSchema),
    defaultValues: toTypedValues(document, mergeFields),
  });
  const [filledAt, setFilledAt] = useState(document.updated_at);
  const { reset } = form;
  const { dirtyFields } = form.formState; // a proxy: it is tracked only when read during render
  const fill = useCallback(
    (source: CertificateDocument) => {
      reset(toTypedValues(source, mergeFields));
      setFilledAt(source.updated_at);
    },
    [reset, mergeFields],
  );
  const { handleSubmit, formError, clearFormError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CertificateTypedValues) =>
      Services.certificateDocuments.updateDocument(
        document.id,
        toDocumentUpdateBody(values, dirtyFields),
      ),
    knownFields: ["purpose", ...manualFields(mergeFields).map((field) => field.name)],
    onSuccess: () => {
      invalidate();
      toast.success(t("edit.done"));
      onClose();
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });
  const isChangedElsewhere = useChangedElsewhere({
    source: document,
    filledAt,
    hasUnsavedChanges: form.formState.isDirty || isPending,
    fill,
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
      holdOpenWhilePending
      submittingLabel={tCommon("saving")}
    >
      {isChangedElsewhere && !isPending && (
        <ChangedElsewhereNotice
          message={tChanged("notice")}
          onLoad={() => {
            fill(document);
            clearFormError();
          }}
        />
      )}
      {inRecord.length > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>
            {t("missing.inRecord", {
              fields: inRecord.map((key) => mergeFieldLabel(key, mergeFields)).join(", "),
            })}
          </AlertDescription>
        </Alert>
      )}
      <TypedValueFields
        form={form}
        mergeFields={mergeFields}
        missing={document.missing_fields}
        isPortalRequest={document.requested_in_portal}
      />
    </FormDialogLayout>
  );
}
