"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";

import type { CertificateDocumentRow } from "@/services";

export type NamedDocument = Pick<CertificateDocumentRow, "id" | "template_name" | "subject_name">;

/** A document in words: its certificate and the person, or the certificate alone when the
 * document is about nobody in the school's records. */
export function useDocumentName() {
  const t = useTranslations("certificates.documents");
  return useCallback(
    ({ template_name: template, subject_name: person }: NamedDocument) =>
      person ? t("nameWithPerson", { template, person }) : template,
    [t],
  );
}
