"use client";

import { useTranslations } from "next-intl";

import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import {
  CERTIFICATE_HEADER_ALIGNS,
  CERTIFICATE_ORIENTATIONS,
  CERTIFICATE_PAPER_SIZES,
  CERTIFICATE_TEMPLATE_LIMITS,
} from "@/services/modules/certificates/certificates-constant";
import { SectionError } from "./section-error";
import type { TemplateSectionProps } from "./template-form";

/** The page and the header printed at its top. */
export function LayoutSection({ form }: TemplateSectionProps) {
  const t = useTranslations("certificates.templates");

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{t("sections.layout")}</legend>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="paper_size"
          label={t("fields.paperSize")}
          placeholder={t("fields.paperSize")}
          options={CERTIFICATE_PAPER_SIZES.map((id) => ({ id, name: t(`paperSize.${id}`) }))}
        />
        <FormSelectField
          form={form}
          name="orientation"
          label={t("fields.orientation")}
          placeholder={t("fields.orientation")}
          options={CERTIFICATE_ORIENTATIONS.map((id) => ({ id, name: t(`orientation.${id}`) }))}
        />
        <FormSwitchField form={form} name="header_config.show_logo" label={t("fields.showLogo")} />
        <FormSwitchField
          form={form}
          name="header_config.show_school_name"
          label={t("fields.showSchoolName")}
        />
        <FormTextField
          form={form}
          name="header_config.title"
          label={t("fields.headerTitle")}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.headerTitle}
        />
        <FormTextField
          form={form}
          name="header_config.subtitle"
          label={t("fields.headerSubtitle")}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.headerSubtitle}
        />
        <FormSelectField
          form={form}
          name="header_config.align"
          label={t("fields.headerAlign")}
          placeholder={t("fields.headerAlign")}
          options={CERTIFICATE_HEADER_ALIGNS.map((id) => ({ id, name: t(`align.${id}`) }))}
        />
      </div>
      <SectionError form={form} name="header_config" />
    </fieldset>
  );
}
