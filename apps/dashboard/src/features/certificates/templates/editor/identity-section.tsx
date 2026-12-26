"use client";

import { useTranslations } from "next-intl";
import { useWatch } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { SUPPORTED_LOCALES } from "@/lib/locale";
import type {
  CertificateCategory,
  CertificateMergeField,
  CertificateSubjectType,
} from "@/services";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_CATEGORY_SUBJECT,
  CERTIFICATE_ONE_PER_SESSION_CATEGORY,
  CERTIFICATE_SUBJECT_TYPES,
  CERTIFICATE_TEMPLATE_LIMITS,
} from "@/services/modules/certificates/certificates-constant";
import { mergeFieldsForSubject } from "@/services/modules/certificates/certificates-helper";
import {
  useCategoryLabel,
  useSubjectLabel,
  useTemplateLocaleLabel,
} from "@/features/certificates/templates/template-labels";
import type { TemplateSectionProps } from "./template-form";

/** `SelectItem` can't carry `""`, the form's value for the school's own language. */
const DEFAULT_LOCALE_OPTION = "default";

interface IdentitySectionProps extends TemplateSectionProps {
  isNew: boolean;
  catalogue: readonly CertificateMergeField[];
}

/** What the template is. All but its name is fixed once it is created. */
export function IdentitySection({ form, isNew, catalogue }: IdentitySectionProps) {
  const t = useTranslations("certificates.templates");
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();
  const localeLabel = useTemplateLocaleLabel();
  const [category, locale] = useWatch({ control: form.control, name: ["category", "locale"] });
  const locales = [...new Set<string>([...SUPPORTED_LOCALES, locale])].filter((id) => id !== "");

  /** A template can't declare another subject's record fields: the API refuses them. */
  function followSubject(picked: string) {
    form.setValue(
      "merge_fields",
      mergeFieldsForSubject(
        form.getValues("merge_fields"),
        catalogue,
        picked as CertificateSubjectType,
      ),
      { shouldDirty: true },
    );
  }

  function followCategory(picked: string) {
    const next = picked as CertificateCategory;
    const subject = CERTIFICATE_CATEGORY_SUBJECT[next];
    if (subject) {
      form.setValue("subject_type", subject, { shouldDirty: true });
      followSubject(subject);
    }
    // `category` is still the one before this pick: its fixed rule doesn't outlive it.
    const isFixedOn = next === CERTIFICATE_ONE_PER_SESSION_CATEGORY;
    if (isFixedOn || category === CERTIFICATE_ONE_PER_SESSION_CATEGORY) {
      form.setValue("one_per_session", isFixedOn, { shouldDirty: true });
    }
  }

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{t("sections.identity")}</legend>
      {!isNew && <p className="text-sm text-muted-foreground">{t("identityFixed")}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="name"
          label={t("fields.name")}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.name}
        />
        <FormTextField
          form={form}
          name="code"
          label={t("fields.code")}
          description={t("fields.codeHint")}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.code}
          disabled={!isNew}
        />
        <FormSelectField
          form={form}
          name="category"
          label={t("fields.category")}
          placeholder={t("fields.category")}
          options={CERTIFICATE_CATEGORIES.map((id) => ({ id, name: categoryLabel(id) }))}
          onPick={followCategory}
          disabled={!isNew}
        />
        <FormSelectField
          form={form}
          name="subject_type"
          label={t("fields.subject")}
          placeholder={t("fields.subject")}
          options={CERTIFICATE_SUBJECT_TYPES.map((id) => ({ id, name: subjectLabel(id) }))}
          onPick={followSubject}
          disabled={!isNew || CERTIFICATE_CATEGORY_SUBJECT[category] !== null}
        />
        <FormSelectField
          form={form}
          name="locale"
          label={t("fields.locale")}
          placeholder={t("fields.locale")}
          emptyOption={{ value: DEFAULT_LOCALE_OPTION, label: localeLabel("") }}
          options={locales.map((id) => ({ id, name: localeLabel(id) }))}
          disabled={!isNew}
        />
      </div>
    </fieldset>
  );
}
