"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services, type CertificateMergeField, type CertificateTemplate } from "@/services";
import {
  buildTemplateContent,
  buildTemplateInput,
  foldNestedFieldErrors,
  templateToFormValues,
  visibleTemplateFields,
} from "@/services/modules/certificates/certificates-helper";
import {
  createCertificateTemplateFormSchema,
  type CertificateTemplateFormValues,
} from "@/services/modules/certificates/certificates.schema";

interface TemplateFormOptions {
  /** The draft being edited; leave out for a new template. */
  template?: CertificateTemplate;
  catalogue: readonly CertificateMergeField[];
  onSaved: (saved: CertificateTemplate) => void;
}

/** The template form and its save: a new template, or a draft's content. */
export function useTemplateForm({ template, catalogue, onSaved }: TemplateFormOptions) {
  const t = useTranslations("certificates.templates");
  const tCommon = useTranslations("common");
  const tChain = useTranslations("approvalChain");

  const schema = useMemo(
    () =>
      createCertificateTemplateFormSchema({
        required: tCommon("requiredField"),
        code: t("validation.code"),
        signatoryName: t("validation.signatoryName"),
        chain: (problem, { allowReportsTo }) => {
          if (problem === "reportsToNotAllowed") return tChain("reportsToNotAllowed");
          return allowReportsTo ? tChain("invalid") : t("validation.chain");
        },
      }),
    [t, tCommon, tChain],
  );
  const form = useForm<CertificateTemplateFormValues>({
    resolver: zodResolver(schema),
    defaultValues: templateToFormValues(template),
  });

  const submit = useFormDialogSubmit({
    form,
    mutationFn: async (values: CertificateTemplateFormValues) => {
      try {
        return template
          ? await Services.certificates.updateTemplate(
              template.id,
              buildTemplateContent(values, catalogue),
            )
          : await Services.certificates.createTemplate(buildTemplateInput(values, catalogue));
      } catch (error) {
        throw foldNestedFieldErrors(error);
      }
    },
    knownFields: () => visibleTemplateFields(form.getValues()),
    onSuccess: (saved) => {
      form.reset(templateToFormValues(saved));
      onSaved(saved);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return { form, ...submit };
}
