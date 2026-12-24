"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import type { CertificateValidity, IssuedCertificate } from "@/services";
import { certificateValidity } from "@/services/modules/certificate-registry/certificate-registry-helper";

const VALIDITY_VARIANTS = {
  issued: "success",
  expired: "warning",
  revoked: "destructive",
} as const satisfies Record<CertificateValidity, string>;

/** What a certificate is worth today, and whether it is a duplicate. */
export function CertificateBadges({ certificate }: { certificate: IssuedCertificate }) {
  const t = useTranslations("certificates.registry");
  const validity = certificateValidity(certificate);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={VALIDITY_VARIANTS[validity]} appearance="light" size="sm">
        {t(`status.${validity}`)}
      </Badge>
      {certificate.is_duplicate && (
        <Badge variant="secondary" appearance="outline" size="sm">
          {t("duplicateBadge")}
        </Badge>
      )}
    </div>
  );
}
