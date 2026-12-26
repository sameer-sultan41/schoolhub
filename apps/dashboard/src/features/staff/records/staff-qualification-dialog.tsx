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
import { Services, type StaffQualificationRecord } from "@/services";
import {
  STAFF_QUALIFICATION_FIELD_MAX,
  STAFF_QUALIFICATION_FIELDS,
  STAFF_QUALIFICATION_GRADE_MAX,
  STAFF_QUALIFICATION_INSTITUTION_MAX,
  STAFF_QUALIFICATION_PURPOSE,
  STAFF_QUALIFICATION_TYPES,
  STAFF_RECORD_TITLE_MAX,
} from "@/services/modules/staff-records/staff-records-constant";
import {
  buildQualificationChanges,
  buildQualificationInput,
  qualificationToFormValues,
} from "@/services/modules/staff-records/staff-records-helper";
import {
  createStaffQualificationSchema,
  type StaffQualificationFormValues,
} from "@/services/modules/staff-records/staff-records.schema";
import { AttachmentFormField } from "./attachment-form-field";
import { useRefreshStaffRecords } from "./use-refresh-staff-records";

/**
 * Adds a qualification, or edits one.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function StaffQualificationDialog({
  staffId,
  record,
  isDecided = false,
  onClose,
}: {
  staffId: string;
  /** The qualification to edit; omitted to add one. */
  record?: StaffQualificationRecord;
  /** Whether it is verified or rejected now, which can change while this is open. */
  isDecided?: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("staff.qualifications");
  const tCommon = useTranslations("common");
  const refresh = useRefreshStaffRecords();
  const [isUploading, setIsUploading] = useState(false);

  const maxYear = new Date().getFullYear();
  const schema = useMemo(
    () =>
      createStaffQualificationSchema(
        {
          required: tCommon("requiredField"),
          // As text: a year takes no thousands separator.
          yearInvalid: t("yearInvalid", { year: String(maxYear) }),
        },
        maxYear,
      ),
    [t, tCommon, maxYear],
  );
  const form = useForm<StaffQualificationFormValues>({
    resolver: zodResolver(schema),
    defaultValues: qualificationToFormValues(record),
  });
  const typeOptions = STAFF_QUALIFICATION_TYPES.map((type) => ({
    id: type,
    name: t(`type.${type}`),
  }));

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StaffQualificationFormValues) =>
      record
        ? Services.staffRecords.updateStaffQualification(
            record.id,
            buildQualificationChanges(values, record),
          )
        : Services.staffRecords.addStaffQualification(staffId, buildQualificationInput(values)),
    knownFields: STAFF_QUALIFICATION_FIELDS,
    onSuccess: () => {
      refresh();
      toast.success(t("saved"));
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      nested
      onOpenChange={onClose}
      title={record ? t("edit") : t("add")}
      description={isDecided ? t("editDecidedDescription") : t("addDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isUploading}
    >
      <FormSelectField
        form={form}
        name="qualification_type"
        label={t("fields.qualificationType")}
        placeholder={t("fields.qualificationType")}
        options={typeOptions}
      />
      <FormTextField
        form={form}
        name="title"
        label={t("fields.title")}
        maxLength={STAFF_RECORD_TITLE_MAX}
      />
      <FormTextField
        form={form}
        name="institution"
        label={t("fields.institution")}
        maxLength={STAFF_QUALIFICATION_INSTITUTION_MAX}
      />
      <FormTextField
        form={form}
        name="field_of_study"
        label={t("fields.fieldOfStudy")}
        maxLength={STAFF_QUALIFICATION_FIELD_MAX}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="year_awarded"
          label={t("fields.yearAwarded")}
          inputMode="numeric"
        />
        <FormTextField
          form={form}
          name="grade"
          label={t("fields.grade")}
          maxLength={STAFF_QUALIFICATION_GRADE_MAX}
        />
      </div>
      <AttachmentFormField
        form={form}
        name="document_file_id"
        purpose={STAFF_QUALIFICATION_PURPOSE}
        label={t("fields.document")}
        description={t("documentHint")}
        initial={
          record?.document_file_id
            ? { id: record.document_file_id, name: t("currentDocument") }
            : undefined
        }
        onUploadingChange={setIsUploading}
      />
    </FormDialogLayout>
  );
}
