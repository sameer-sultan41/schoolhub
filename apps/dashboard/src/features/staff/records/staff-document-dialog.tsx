"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services } from "@/services";
import {
  STAFF_DOCUMENT_FIELDS,
  STAFF_DOCUMENT_NOTES_MAX,
  STAFF_DOCUMENT_PURPOSE,
  STAFF_DOCUMENT_TYPES,
  STAFF_RECORD_TITLE_MAX,
} from "@/services/modules/staff-records/staff-records-constant";
import { buildStaffDocumentInput } from "@/services/modules/staff-records/staff-records-helper";
import {
  createStaffDocumentSchema,
  type StaffDocumentFormValues,
} from "@/services/modules/staff-records/staff-records.schema";
import { AttachmentFormField } from "./attachment-form-field";
import { useRefreshStaffRecords } from "./use-refresh-staff-records";

/**
 * Uploads a document to a staff member's record.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function StaffDocumentDialog({
  staffId,
  onClose,
}: {
  staffId: string;
  onClose: () => void;
}) {
  const t = useTranslations("staff.documents");
  const tCommon = useTranslations("common");
  const refresh = useRefreshStaffRecords();
  const [isUploading, setIsUploading] = useState(false);

  const schema = useMemo(
    () =>
      createStaffDocumentSchema({
        required: tCommon("requiredField"),
        fileRequired: t("fileRequired"),
      }),
    [t, tCommon],
  );
  const form = useForm<StaffDocumentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      file_id: "",
      document_type: STAFF_DOCUMENT_TYPES[0],
      title: "",
      notes: "",
      expires_at: "",
    },
  });
  const typeOptions = STAFF_DOCUMENT_TYPES.map((type) => ({ id: type, name: t(`type.${type}`) }));

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StaffDocumentFormValues) =>
      Services.staffRecords.addStaffDocument(staffId, buildStaffDocumentInput(values)),
    knownFields: STAFF_DOCUMENT_FIELDS,
    onSuccess: () => {
      refresh();
      toast.success(t("uploaded"));
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      nested
      onOpenChange={onClose}
      title={t("upload")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isUploading}
    >
      <AttachmentFormField
        form={form}
        name="file_id"
        purpose={STAFF_DOCUMENT_PURPOSE}
        label={t("fields.file")}
        description={t("fileHint")}
        onUploadingChange={setIsUploading}
      />
      <FormSelectField
        form={form}
        name="document_type"
        label={t("fields.documentType")}
        placeholder={t("fields.documentType")}
        options={typeOptions}
      />
      <FormTextField
        form={form}
        name="title"
        label={t("fields.title")}
        maxLength={STAFF_RECORD_TITLE_MAX}
      />
      <FormTextField form={form} name="expires_at" type="date" label={t("fields.expiresAt")} />
      <FormTextField
        form={form}
        name="notes"
        label={t("fields.notes")}
        maxLength={STAFF_DOCUMENT_NOTES_MAX}
      />
    </FormDialogLayout>
  );
}
