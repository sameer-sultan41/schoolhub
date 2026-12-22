"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormControl, FormField, FormItem, FormMessage } from "@schoolhub/ui";

import { AttachmentUploader, type UploadedAttachment } from "@/components/attachment-uploader";
import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { DOCUMENT_TYPE_LABEL_KEY } from "@/features/admissions/admissions-labels";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services } from "@/services";
import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import { buildAttachDocumentInput } from "@/services/modules/admissions/application-documents/application-documents-helper";
import {
  createUploadDocumentSchema,
  DOCUMENT_TITLE_MAX,
  type UploadDocumentValues,
} from "@/services/modules/admissions/application-documents/application-documents.schema";
import { ADMISSIONS_DOCUMENT_PURPOSE } from "@/services/modules/files/files-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface UploadDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
}

/**
 * Staff upload a document on an applicant's behalf: the file goes up first through the normal
 * `/files` flow (`AttachmentUploader`), then is attached to the application by id. Mounted only
 * while open.
 */
export function UploadDocumentDialog({
  open,
  onOpenChange,
  applicationId,
}: UploadDocumentDialogProps) {
  const t = useTranslations("admissions");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const [attachment, setAttachment] = useState<UploadedAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const schema = useMemo(() => createUploadDocumentSchema(messages), [messages]);
  const form = useForm<UploadDocumentValues>({
    resolver: zodResolver(schema),
    defaultValues: { document_type: "", title: "", file_id: "" },
  });
  const typeOptions = useMemo(
    () =>
      ADMISSION_DOCUMENT_TYPES.map((value) => ({
        id: value,
        name: enumLabel(t, DOCUMENT_TYPE_LABEL_KEY, value),
      })),
    [t],
  );

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: UploadDocumentValues) =>
      Services.applicationDocuments.attachApplicationDocument(
        buildAttachDocumentInput(applicationId, values),
      ),
    knownFields: ["document_type", "title", "file_id"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("applications.documents.upload.done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("applications.documents.upload.title")}
      description={t("applications.documents.upload.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("applications.documents.upload.submitting")}
      submitLabel={t("applications.documents.upload.confirm")}
      submitDisabled={isUploading}
    >
      <FormSelectField
        form={form}
        name="document_type"
        label={t("applications.documents.upload.type")}
        placeholder={t("applications.documents.upload.type")}
        options={typeOptions}
      />
      <FormTextField
        form={form}
        name="title"
        label={t("applications.documents.upload.documentTitle")}
        maxLength={DOCUMENT_TITLE_MAX}
      />
      <FormField
        control={form.control}
        name="file_id"
        render={() => (
          <FormItem>
            <FormControl>
              <AttachmentUploader
                purpose={ADMISSIONS_DOCUMENT_PURPOSE}
                label={t("applications.documents.upload.file")}
                value={attachment}
                onChange={(next) => {
                  setAttachment(next);
                  form.setValue("file_id", next[0]?.id ?? "", {
                    shouldValidate: form.formState.isSubmitted,
                  });
                }}
                onUploadingChange={setIsUploading}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
