"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { GENDER_VALUES } from "@schoolhub/types";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import type { ApplicationFormValues } from "@/services/modules/admissions/applications/application-form.schema";
import {
  APPLICATION_EMAIL_MAX,
  APPLICATION_NAME_MAX,
  APPLICATION_PHONE_MAX,
} from "@/services/modules/admissions/applications/applications-constant";
import { NO_ANSWER_OPTION } from "./application-answer-fields";

/** The applicant and the guardian: what every application asks, whatever its campaign. */
export function ApplicationApplicantFields({
  form,
  emailHint,
}: {
  form: UseFormReturn<ApplicationFormValues>;
  emailHint?: string;
}) {
  const t = useTranslations("admissions.applications");

  return (
    <>
      <FormTextField
        form={form}
        name="applicant_name"
        label={t("fields.applicant_name")}
        maxLength={APPLICATION_NAME_MAX}
        dir="auto"
      />
      <FormTextField
        form={form}
        name="applicant_dob"
        type="date"
        label={t("fields.applicant_dob")}
      />
      <FormSelectField
        form={form}
        name="applicant_gender"
        label={t("overview.gender")}
        placeholder={t("form.noGender")}
        emptyOption={{ value: NO_ANSWER_OPTION, label: t("form.noGender") }}
        options={GENDER_VALUES.map((value) => ({ id: value, name: t(`gender.${value}`) }))}
      />
      <FormTextField
        form={form}
        name="guardian_name"
        label={t("fields.guardian_name")}
        maxLength={APPLICATION_NAME_MAX}
        dir="auto"
      />
      <FormTextField
        form={form}
        name="guardian_phone"
        type="tel"
        label={t("fields.guardian_phone")}
        maxLength={APPLICATION_PHONE_MAX}
      />
      <FormTextField
        form={form}
        name="guardian_email"
        type="email"
        label={t("overview.guardianEmail")}
        maxLength={APPLICATION_EMAIL_MAX}
        description={emailHint}
      />
    </>
  );
}
