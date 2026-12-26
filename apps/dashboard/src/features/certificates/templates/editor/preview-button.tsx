"use client";

import { useTranslations } from "next-intl";

import { PdfPreviewButton } from "@/features/certificates/shared/pdf-preview-button";
import { Services } from "@/services";

/** Opens the server's PDF of the saved template, filled with sample data, in a new tab. */
export function PreviewButton({
  templateId,
  hasUnsavedChanges,
}: {
  templateId: string;
  hasUnsavedChanges: boolean;
}) {
  const t = useTranslations("certificates.templates.preview");

  return (
    <PdfPreviewButton
      loadPdf={() => Services.certificates.previewTemplate(templateId)}
      label={t(hasUnsavedChanges ? "saveFirst" : "open")}
      disabled={hasUnsavedChanges}
    />
  );
}
