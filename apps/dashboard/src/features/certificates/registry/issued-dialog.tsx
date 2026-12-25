"use client";

import { useTranslations } from "next-intl";

import { CopyButton } from "@/components/copy-button";
import { Fact } from "@/features/certificates/shared/fact";
import { PlainDialog } from "@/features/certificates/shared/plain-dialog";
import type { IssuedCertificate } from "@/services";
import { CertificatePdfStatus } from "./certificate-pdf-status";
import { useCertificate } from "./use-certificate";

/** What was just issued: its number, its verification link and its PDF as soon as it is made.
 * Mounted only while open. */
export function IssuedDialog({
  certificate: issued,
  onClose,
}: {
  certificate: IssuedCertificate;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.registry");
  const { data } = useCertificate(issued.id);
  const certificate = data ?? issued;

  return (
    <PlainDialog
      title={t(certificate.is_duplicate ? "issued.duplicateTitle" : "issued.title")}
      onClose={onClose}
    >
      <p role="status" className="text-sm text-muted-foreground">
        {t("issued.description")}
      </p>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Fact label={t("fields.serial")}>
          <span dir="ltr">{certificate.serial_number}</span>
        </Fact>
        <Fact label={t("fields.pdf")}>
          <CertificatePdfStatus certificate={certificate} />
        </Fact>
        <Fact label={t("fields.verification")}>
          <VerificationLink url={certificate.verification_url} />
        </Fact>
      </dl>
    </PlainDialog>
  );
}

/** The public check's address as the API sends it, to copy. */
export function VerificationLink({ url }: { url: string }) {
  const t = useTranslations("certificates.registry");
  return (
    <span className="flex items-start gap-1">
      <span dir="ltr" className="min-w-0 break-all">
        {url}
      </span>
      <CopyButton value={url} label={t("copyLink")} />
    </span>
  );
}
