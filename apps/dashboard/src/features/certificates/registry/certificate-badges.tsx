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
  return (
    <CertificateStatusBadges
      validity={certificateValidity(certificate)}
      isDuplicate={certificate.is_duplicate}
    />
  );
}

export interface CertificateStatusBadgesProps {
  validity: CertificateValidity;
  isDuplicate: boolean;
}

/** The same badges for a report row, which has a status but no certificate behind it. */
export function CertificateStatusBadges({ validity, isDuplicate }: CertificateStatusBadgesProps) {
  const t = useTranslations("certificates.registry");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={VALIDITY_VARIANTS[validity]} appearance="light" size="sm">
        {t(`status.${validity}`)}
      </Badge>
      {isDuplicate && (
        <Badge variant="secondary" appearance="outline" size="sm">
          {t("duplicateBadge")}
        </Badge>
      )}
    </div>
  );
}
