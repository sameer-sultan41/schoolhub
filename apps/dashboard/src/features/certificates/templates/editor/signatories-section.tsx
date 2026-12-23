"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus, Trash2 } from "lucide-react";
import { useFieldArray, useWatch } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { PhotoUploadField } from "@/components/photo-upload-field";
import {
  CERTIFICATE_NAME_SOURCES,
  CERTIFICATE_TEMPLATE_LIMITS,
} from "@/services/modules/certificates/certificates-constant";
import {
  CERTIFICATE_SIGNATURE_MIME_TYPES,
  CERTIFICATE_SIGNATURE_PURPOSE,
} from "@/services/modules/files/files-constant";
import { SectionError } from "./section-error";
import type { TemplateSectionProps } from "./template-form";

const NEW_SIGNATORY = {
  title: "",
  name_source: "approver" as const,
  name: "",
  signature_file_id: "",
};
const SIGNATURE_ACCEPT = CERTIFICATE_SIGNATURE_MIME_TYPES.join(",");
/** The section unmounts with its form, so an upload it started always belongs to that form. */
const uploadStillWanted = () => () => true;

interface SignatoriesSectionProps extends TemplateSectionProps {
  isUploading: boolean;
  /** Must be stable: each row's upload field depends on it. */
  onUploadingChange: (rowId: string, uploading: boolean) => void;
}

/** Who signs. While a signature uploads, rows can't be added or removed: the upload is stored by
 * the row's position. */
export function SignatoriesSection({
  form,
  editable,
  isUploading,
  onUploadingChange,
}: SignatoriesSectionProps) {
  const t = useTranslations("certificates.templates");
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "signatory_config",
  });
  const isFull = fields.length >= CERTIFICATE_TEMPLATE_LIMITS.signatories;

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{t("sections.signatories")}</legend>
      <p className="text-sm text-muted-foreground">{t("signatories.hint")}</p>
      {fields.length === 0 && <p className="text-sm">{t("signatories.empty")}</p>}
      {fields.map((field, index) => (
        <SignatoryRow
          key={field.id}
          form={form}
          editable={editable}
          rowId={field.id}
          index={index}
          isUploading={isUploading}
          onUploadingChange={onUploadingChange}
          onRemove={() => {
            remove(index);
          }}
        />
      ))}
      <SectionError form={form} name="signatory_config" />
      {editable && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isFull || isUploading}
          onClick={() => {
            append(NEW_SIGNATORY);
          }}
        >
          <Plus aria-hidden="true" />
          {t("signatories.add")}
        </Button>
      )}
    </fieldset>
  );
}

interface SignatoryRowProps extends SignatoriesSectionProps {
  rowId: string;
  index: number;
  onRemove: () => void;
}

function SignatoryRow({
  form,
  editable,
  rowId,
  index,
  isUploading,
  onUploadingChange,
  onRemove,
}: SignatoryRowProps) {
  const t = useTranslations("certificates.templates");
  const [nameSource, title, signatureFileId] = useWatch({
    control: form.control,
    name: [
      `signatory_config.${index}.name_source`,
      `signatory_config.${index}.title`,
      `signatory_config.${index}.signature_file_id`,
    ],
  });
  const reportUploading = useCallback(
    (uploading: boolean) => {
      onUploadingChange(rowId, uploading);
    },
    [onUploadingChange, rowId],
  );
  const position = index + 1;

  return (
    <div
      role="group"
      aria-label={t("signatories.row", { position })}
      className="space-y-3 rounded-md border border-border p-3"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name={`signatory_config.${index}.title`}
          label={t("signatories.title")}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.label}
        />
        <FormSelectField
          form={form}
          name={`signatory_config.${index}.name_source`}
          label={t("signatories.nameSource")}
          placeholder={t("signatories.nameSource")}
          options={CERTIFICATE_NAME_SOURCES.map((id) => ({ id, name: t(`nameSource.${id}`) }))}
          disabled={isUploading}
        />
        {nameSource === "fixed" && (
          <>
            <FormTextField
              form={form}
              name={`signatory_config.${index}.name`}
              label={t("signatories.name")}
              maxLength={CERTIFICATE_TEMPLATE_LIMITS.signatoryName}
            />
            <div className="space-y-2">
              <PhotoUploadField
                form={form}
                fileIdField={`signatory_config.${index}.signature_file_id`}
                fallbackName={title}
                label={t("signatories.signature")}
                accept={SIGNATURE_ACCEPT}
                uploadPurpose={CERTIFICATE_SIGNATURE_PURPOSE}
                onUploadStart={uploadStillWanted}
                onUploadingChange={reportUploading}
              />
              {editable && signatureFileId !== "" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isUploading}
                  onClick={() => {
                    form.setValue(`signatory_config.${index}.signature_file_id`, "", {
                      shouldDirty: true,
                    });
                  }}
                >
                  {t("signatories.removeSignature")}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      {editable && (
        <Button type="button" variant="ghost" size="sm" disabled={isUploading} onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          {t("signatories.remove", { position })}
        </Button>
      )}
    </div>
  );
}
