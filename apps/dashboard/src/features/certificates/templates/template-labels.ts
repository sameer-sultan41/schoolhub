"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";

import { enumLabel } from "@/lib/enum-label";
import type { CertificateCategory, CertificateSubjectType } from "@/services";

const CATEGORY_KEYS: Record<CertificateCategory, string> = {
  bonafide: "bonafide",
  transfer_certificate: "transfer_certificate",
  character_certificate: "character_certificate",
  staff_experience_letter: "staff_experience_letter",
  staff_appointment_letter: "staff_appointment_letter",
  staff_noc: "staff_noc",
  custom: "custom",
};
const SUBJECT_KEYS: Record<CertificateSubjectType, string> = {
  student: "student",
  staff: "staff",
  other: "other",
};

/** Each label function is stable, so a table's memoised columns can use it. */
export function useCategoryLabel() {
  const t = useTranslations("certificates.templates.category");
  return useCallback((category: CertificateCategory) => enumLabel(t, CATEGORY_KEYS, category), [t]);
}

export function useSubjectLabel() {
  const t = useTranslations("certificates.templates.subject");
  return useCallback((subject: CertificateSubjectType) => enumLabel(t, SUBJECT_KEYS, subject), [t]);
}

/** A template's language in words; blank is the school's own default. */
export function useTemplateLocaleLabel() {
  const t = useTranslations("certificates.templates.locale");
  return useCallback(
    (locale: string | undefined) => {
      if (!locale) return t("default");
      return t.has(locale) ? t(locale) : locale;
    },
    [t],
  );
}
