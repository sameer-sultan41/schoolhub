"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";

import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";

const NEW_TAB = "_blank";
/** The tab reads the PDF from memory, so its link must outlive a slow start of the viewer. */
const PREVIEW_LINK_LIFETIME_MS = 60_000;

export interface PdfPreviewButtonProps {
  /** Reads the PDF from the module's own route. */
  loadPdf: () => Promise<Blob>;
  /** The button's text; "Preview" when left out. */
  label?: string;
  disabled?: boolean;
}

/** Opens a PDF the server renders in a new tab. */
export function PdfPreviewButton({ loadPdf, label, disabled }: PdfPreviewButtonProps) {
  const t = useTranslations("certificates.templates.preview");
  const tErrors = useTranslations("errors");
  // Handled here, not on `mutate`: those callbacks are dropped if the person leaves the page
  // first, which would strand the empty tab.
  const preview = useMutation<Blob, Error, Window>({
    mutationFn: loadPdf,
    gcTime: 0,
    onSuccess: (pdf, tab) => {
      const url = URL.createObjectURL(pdf);
      tab.location.replace(url);
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, PREVIEW_LINK_LIFETIME_MS);
    },
    onError: (error, tab) => {
      tab.close();
      toast.error(
        resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, t("failed"), NON_FIELD),
      );
    },
  });

  function openPreview() {
    // Opened inside the click: a tab opened after the request would be blocked as a pop-up.
    const tab = window.open("", NEW_TAB);
    if (!tab) {
      toast.error(t("popupBlocked"));
      return;
    }
    tab.opener = null;
    preview.mutate(tab);
  }

  return (
    <Button
      variant="outline"
      disabled={disabled}
      onClick={openPreview}
      isLoading={preview.isPending}
      loadingLabel={t("opening")}
    >
      <ExternalLink aria-hidden="true" />
      {label ?? t("open")}
    </Button>
  );
}
