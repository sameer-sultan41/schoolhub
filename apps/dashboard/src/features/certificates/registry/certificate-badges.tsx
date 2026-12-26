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
  const validity = certificateValidity(certificate);
  return (
    <StatusBadges
      validity={validity}
      variant={VALIDITY_VARIANTS[validity]}
      isDuplicate={certificate.is_duplicate}
    />
  );
}

export interface StoredStatusBadgesProps {
  status: IssuedCertificate["status"];
  isDuplicate: boolean;
}

/** The badges for a row that has only the stored status. "Issued" is neutral, not green: the
 * certificate may have expired since. */
export function StoredStatusBadges({ status, isDuplicate }: StoredStatusBadgesProps) {
  return (
    <StatusBadges
      validity={status}
      variant={status === "issued" ? "secondary" : VALIDITY_VARIANTS[status]}
      isDuplicate={isDuplicate}
    />
  );
}

interface StatusBadgesProps {
  validity: CertificateValidity;
  variant: (typeof VALIDITY_VARIANTS)[CertificateValidity] | "secondary";
  isDuplicate: boolean;
}

function StatusBadges({ validity, variant, isDuplicate }: StatusBadgesProps) {
  const t = useTranslations("certificates.registry");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={variant} appearance="light" size="sm">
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
