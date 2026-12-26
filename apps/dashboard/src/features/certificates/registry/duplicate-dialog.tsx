"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError, Services, type IssuedCertificate } from "@/services";
import { certificateValidity } from "@/services/modules/certificate-registry/certificate-registry-helper";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { IssuedDialog } from "./issued-dialog";
import type { DuplicateKeys } from "./use-duplicate-keys";
import { useRenderJobs } from "./use-render-jobs";

/** Whether the server looked at this request and refused it, so that nothing was made. A lost
 * answer leaves that open, and a 401 or 403 comes before the server looks at the key. */
function isRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    !error.isTransient &&
    !error.isUnauthenticated &&
    !error.isPermissionDenied
  );
}

/** Issues another copy of a certificate, then shows it. Mounted only while open. */
export function DuplicateDialog({
  certificate,
  keys,
  onClose,
}: {
  certificate: IssuedCertificate;
  keys: DuplicateKeys;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.registry.duplicate");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { track } = useRenderJobs();
  const [duplicate, setDuplicate] = useState<IssuedCertificate | null>(null);
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () =>
      Services.certificateRegistry.issueDuplicate(certificate.id, keys.keyFor(certificate.id)),
    onSuccess: ({ certificate: issued, jobId }) => {
      keys.forget(certificate.id);
      track([issued.id], jobId);
      invalidate();
      setDuplicate(issued);
    },
    onError: (failure) => {
      if (isRefusal(failure)) keys.forget(certificate.id);
      invalidate();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const isExpired = certificateValidity(certificate) === "expired";
  if (duplicate) return <IssuedDialog certificate={duplicate} onClose={onClose} />;
  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t(isExpired ? "descriptionExpired" : "description", {
        serial: certificate.serial_number,
      })}
      confirmLabel={t("confirm")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
