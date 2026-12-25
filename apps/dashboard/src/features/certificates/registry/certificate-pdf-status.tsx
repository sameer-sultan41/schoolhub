"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button } from "@schoolhub/ui";
import { Download, RotateCcw } from "lucide-react";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { downloadFile } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type IssuedCertificate } from "@/services";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { CERTIFICATE_ISSUE } from "./registry-permissions";
import { useCertificatePdf } from "./use-certificate-pdf";
import { useRenderJobs } from "./use-render-jobs";

/** A certificate's PDF: Download once it is stored, "Preparing PDF" until then, and Retry when it
 * wasn't made, for a viewer who may issue. */
export function CertificatePdfStatus({ certificate }: { certificate: IssuedCertificate }) {
  const t = useTranslations("certificates.registry.pdf");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { track } = useRenderJobs();
  const { state, isImageUnavailable, isPolling, checkAgain } = useCertificatePdf(certificate);
  const { id, serial_number: serial } = certificate;

  function showRefusal(error: Error, fallback: string) {
    toast.error(resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, fallback, NON_FIELD));
    invalidate();
  }

  const download = useMutation({
    mutationFn: () => Services.certificateRegistry.fetchCertificateDownloadUrl(id),
    // The signed link works on its own, so it isn't kept.
    gcTime: 0,
    onSuccess: (url) => {
      downloadFile(url);
    },
    onError: (error) => {
      showRefusal(error, t("downloadFailed"));
    },
  });
  const render = useMutation({
    mutationFn: () => Services.certificateRegistry.renderCertificate(id),
    onSuccess: ({ jobId }) => {
      track([id], jobId);
    },
    onError: (error) => {
      showRefusal(error, t("retryFailed"));
    },
  });

  if (state === "ready") {
    return (
      <Button
        variant="outline"
        size="sm"
        aria-label={t("downloadNamed", { serial })}
        isLoading={download.isPending}
        loadingLabel={t("downloading")}
        onClick={() => {
          download.mutate();
        }}
      >
        <Download aria-hidden="true" />
        {t("download")}
      </Button>
    );
  }

  const canRetry = state === "failed" && hasPermission(currentUser, CERTIFICATE_ISSUE);
  const canCheck = state === "preparing" && !isPolling;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge
        variant={state === "failed" ? "destructive" : "secondary"}
        appearance="light"
        size="sm"
      >
        {t(state)}
      </Badge>
      {state === "failed" && isImageUnavailable && (
        <p className="w-full max-w-72 text-xs whitespace-normal text-muted-foreground">
          {t("imageUnavailable")}
        </p>
      )}
      {canRetry && (
        <Button
          variant="outline"
          size="sm"
          aria-label={t("retryNamed", { serial })}
          isLoading={render.isPending}
          loadingLabel={t("retrying")}
          onClick={() => {
            render.mutate();
          }}
        >
          <RotateCcw aria-hidden="true" />
          {t("retry")}
        </Button>
      )}
      {canCheck && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("checkAgainNamed", { serial })}
          onClick={checkAgain}
        >
          {t("checkAgain")}
        </Button>
      )}
    </div>
  );
}
