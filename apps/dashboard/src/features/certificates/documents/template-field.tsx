"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useTemplateLocaleLabel } from "@/features/certificates/templates/template-labels";
import { resolveErrorMessage } from "@/lib/error-message";
import type { CertificateTemplateRow } from "@/services";

export interface TemplateFieldProps<
  TValues extends FieldValues & { document_template_id: string },
> {
  form: UseFormReturn<TValues>;
  templates: Pick<
    UseQueryResult<CertificateTemplateRow[]>,
    "data" | "isPending" | "isError" | "error" | "refetch"
  >;
  /** Leaves out the templates this form can't use. */
  accepts?: (template: CertificateTemplateRow) => boolean;
  onPick: (template: CertificateTemplateRow) => void;
}

/** The template in use to prepare from; one in another language than the school's says which. */
export function TemplateField<TValues extends FieldValues & { document_template_id: string }>({
  form,
  templates,
  accepts = () => true,
  onPick,
}: TemplateFieldProps<TValues>) {
  const t = useTranslations("certificates.documents.form");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const localeLabel = useTemplateLocaleLabel();

  if (templates.isError && !templates.data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <p>{resolveErrorMessage(templates.error, tErrors, t("templatesFailed"))}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void templates.refetch();
            }}
          >
            {tCommon("retry")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const usable = (templates.data ?? []).filter(accepts);
  return (
    <FormSelectField
      form={form}
      name={"document_template_id" as Path<TValues>}
      label={t("template")}
      placeholder={templates.isPending ? tCommon("loading") : t("chooseTemplate")}
      disabled={templates.isPending}
      options={usable.map(({ id, name, locale }) => ({
        id,
        name: locale ? t("templateInLanguage", { name, language: localeLabel(locale) }) : name,
      }))}
      description={templates.data && usable.length === 0 ? t("noTemplates") : undefined}
      onPick={(id) => {
        const picked = usable.find((template) => template.id === id);
        if (picked) onPick(picked);
      }}
    />
  );
}
