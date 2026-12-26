"use client";

import { useTranslations } from "next-intl";
import type { Path, UseFormReturn } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import type { CertificateTemplateRow } from "@/services";
import {
  CERTIFICATE_DOCUMENT_LIMITS as LIMITS,
  CERTIFICATE_PURPOSE_FIELD,
} from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  isPurposeRequired,
  manualFields,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import type { CertificateTypedValues } from "@/services/modules/certificate-documents/certificate-documents.schema";

interface TypedFieldProps<TValues extends CertificateTypedValues> {
  form: UseFormReturn<TValues>;
  name: Path<TValues>;
  label: string;
  required: boolean;
  maxLength: number;
  hint?: string;
  /** Said after the hint, and also while the field is still blank. */
  notice?: string | undefined;
  /** The document still needs it: said under the field, in place of the hint, until it is filled. */
  isMissing?: boolean;
}

/** One typed value; the portal request form uses it too. */
export function TypedField<TValues extends CertificateTypedValues>({
  form,
  name,
  label,
  required,
  maxLength,
  hint,
  notice,
  isMissing = false,
}: TypedFieldProps<TValues>) {
  const t = useTranslations("certificates.documents.form");
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => {
        const raw: unknown = field.value;
        const value = typeof raw === "string" ? raw : "";
        const isStillBlank = isMissing && value.trim() === "";
        const description = [isStillBlank ? t("stillBlank") : hint, notice]
          .filter(Boolean)
          .join(" ");
        return (
          <FormItem>
            <FormLabel required={required}>{label}</FormLabel>
            <FormControl required={required}>
              <Textarea rows={2} maxLength={maxLength} {...field} value={value} />
            </FormControl>
            {description && <FormDescription>{description}</FormDescription>}
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}

export interface TypedValueFieldsProps<TValues extends CertificateTypedValues> {
  form: UseFormReturn<TValues>;
  mergeFields: CertificateTemplateRow["merge_fields"];
  /** Keys of the required fields the document still has blank. */
  missing?: readonly string[];
  /** The family that asked in the portal reads the purpose, so the office is told. */
  isPortalRequest?: boolean;
}

/** The values the office types: the template's manual fields, then the purpose. */
export function TypedValueFields<TValues extends CertificateTypedValues>({
  form,
  mergeFields,
  missing = [],
  isPortalRequest = false,
}: TypedValueFieldsProps<TValues>) {
  const t = useTranslations("certificates.documents.form");
  const printsPurpose = (mergeFields ?? []).some(
    (field) => field.key === CERTIFICATE_PURPOSE_FIELD,
  );

  return (
    <>
      {manualFields(mergeFields).map(({ name, label, required }) => (
        <TypedField
          key={name}
          form={form}
          name={name as Path<TValues>}
          label={label}
          required={required}
          maxLength={LIMITS.manual}
          isMissing={missing.includes(name)}
        />
      ))}
      <TypedField
        form={form}
        name={"purpose" as Path<TValues>}
        label={t("purpose")}
        required={isPurposeRequired(mergeFields)}
        maxLength={LIMITS.purpose}
        hint={t(printsPurpose ? "purposePrinted" : "purposeKept")}
        notice={isPortalRequest ? t("purposeSeenByFamily") : undefined}
        isMissing={missing.includes(CERTIFICATE_PURPOSE_FIELD)}
      />
    </>
  );
}
