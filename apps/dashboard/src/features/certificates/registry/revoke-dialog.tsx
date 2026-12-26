"use client";

import { useTranslations } from "next-intl";

import { ReasonDialog } from "@/components/reason-dialog";
import { Services, type IssuedCertificate } from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

const REASON_FIELDS = ["reason"] as const;

/** Revokes a certificate for good, with a reason. Mounted only while open. */
export function RevokeDialog({
  certificate,
  onClose,
}: {
  certificate: IssuedCertificate;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.registry.revoke");
  return (
    <ReasonDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title", { serial: certificate.serial_number })}
      intro={t(certificate.is_duplicate ? "introDuplicate" : "introOriginal")}
      reasonLabel={t("reason")}
      reasonMax={CERTIFICATE_DOCUMENT_LIMITS.cancelReason}
      submitLabel={t("confirm")}
      doneMessage={t("done", { serial: certificate.serial_number })}
      queryModule={CERTIFICATES_QUERY_MODULE}
      action={(reason, idempotencyKey) =>
        Services.certificateRegistry.revokeCertificate(certificate.id, reason, idempotencyKey)
      }
      refreshOnRefusal
      knownFields={REASON_FIELDS}
    />
  );
}
