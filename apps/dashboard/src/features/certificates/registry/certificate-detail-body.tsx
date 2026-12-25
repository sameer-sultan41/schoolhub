"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import { Fact } from "@/features/certificates/shared/fact";
import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { useSchoolDate } from "@/hooks/use-school-time-zone";
import { EMPTY_VALUE } from "@/lib/constants";
import type { IssuedCertificate } from "@/services";
import { CertificatePdfStatus } from "./certificate-pdf-status";
import { VerificationLink } from "./issued-dialog";

export interface CertificateDetailBodyProps {
  certificate: IssuedCertificate;
  /** Opens another certificate in this one's place. */
  onOpen: (id: string) => void;
}

/** One certificate's own facts, its PDF, its verification link and what it is a duplicate of. */
export function CertificateDetailBody({ certificate, onOpen }: CertificateDetailBodyProps) {
  const t = useTranslations("certificates.registry");
  const categoryLabel = useCategoryLabel();
  const schoolDate = useSchoolDate();
  const { original_certificate_id: originalId, revoked_at: revokedAt } = certificate;

  return (
    <>
      {revokedAt && (
        <Alert variant="destructive" appearance="light">
          <AlertDescription>
            {t("detail.revoked", { date: schoolDate(revokedAt) })}
          </AlertDescription>
        </Alert>
      )}
      {originalId && (
        <Alert variant="info" appearance="light">
          <AlertDescription>
            <p>{t("detail.isDuplicate")}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpen(originalId);
              }}
            >
              {t("detail.openOriginal")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Fact label={t("fields.category")}>{categoryLabel(certificate.certificate_type)}</Fact>
        <Fact label={t("fields.session")}>{certificate.academic_session_name ?? EMPTY_VALUE}</Fact>
        <Fact label={t("fields.issuedAt")}>{schoolDate(certificate.issued_at)}</Fact>
        <Fact label={t("fields.expiresAt")}>
          {certificate.expires_at ? schoolDate(certificate.expires_at) : t("detail.noExpiry")}
        </Fact>
        <Fact label={t("fields.approvedBy")}>
          {certificate.auto_approved
            ? t("detail.noApprovalNeeded")
            : certificate.approved_by_name || EMPTY_VALUE}
        </Fact>
        <Fact label={t("fields.pdf")}>
          <CertificatePdfStatus certificate={certificate} />
        </Fact>
      </dl>
      <dl>
        <Fact label={t("fields.verification")}>
          <VerificationLink url={certificate.verification_url} />
        </Fact>
      </dl>
    </>
  );
}
