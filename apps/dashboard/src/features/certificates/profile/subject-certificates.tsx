"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@schoolhub/ui";
import { Award } from "lucide-react";

import { CopyButton } from "@/components/copy-button";
import { LoadErrorCard } from "@/components/load-error-card";
import { CertificateBadges } from "@/features/certificates/registry/certificate-badges";
import { CertificatePdfStatus } from "@/features/certificates/registry/certificate-pdf-status";
import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { useSchoolDate } from "@/hooks/use-school-time-zone";
import { resolveErrorMessage } from "@/lib/error-message";
import { isModuleDisabled } from "@/lib/is-module-disabled";
import { queryKeys } from "@/lib/query-client";
import { Services, type IssuedCertificate } from "@/services";
import {
  CERTIFICATE_NEWEST_FIRST,
  CERTIFICATE_REGISTRY_RESOURCE,
  CERTIFICATES_PER_PERSON_MAX,
} from "@/services/modules/certificate-registry/certificate-registry-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** Whose certificates to list. */
export type CertificateHolder = { studentId: string } | { staffId: string };

/** One person's certificates, newest first, on their profile. */
export function SubjectCertificates({ holder }: { holder: CertificateHolder }) {
  const t = useTranslations("certificates.profile");
  const tErrors = useTranslations("errors");
  const pageQuery = {
    ...holder,
    pageSize: CERTIFICATES_PER_PERSON_MAX,
    ordering: CERTIFICATE_NEWEST_FIRST,
  };
  const query = useQuery({
    queryKey: queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_REGISTRY_RESOURCE, pageQuery),
    queryFn: () => Services.certificateRegistry.fetchCertificatePage(pageQuery),
  });

  if (isModuleDisabled(query.error)) {
    return <p className="text-sm text-muted-foreground">{t("moduleOff")}</p>;
  }
  if (query.data === undefined) {
    return query.isError ? (
      <LoadErrorCard
        message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    ) : (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  const { items } = query.data;
  if (items.length === 0) {
    return <EmptyState icon={Award} title={t("emptyTitle")} description={t("emptyDescription")} />;
  }
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={t("listLabel")} className="flex flex-col gap-3">
        {items.map((certificate) => (
          <CertificateItem key={certificate.id} certificate={certificate} />
        ))}
      </ul>
      {items.length === CERTIFICATES_PER_PERSON_MAX && (
        <p className="text-sm text-muted-foreground">
          {t("limited", { max: CERTIFICATES_PER_PERSON_MAX })}
        </p>
      )}
    </div>
  );
}

function CertificateItem({ certificate }: { certificate: IssuedCertificate }) {
  const t = useTranslations("certificates");
  const categoryLabel = useCategoryLabel();
  const schoolDate = useSchoolDate();
  const { serial_number: serial, expires_at: expiresAt } = certificate;
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">
            {categoryLabel(certificate.certificate_type)}
          </p>
          <p className="text-xs break-words text-muted-foreground">
            <span dir="ltr">{serial}</span>
          </p>
        </div>
        <CertificateBadges certificate={certificate} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("profile.issuedOn", { date: schoolDate(certificate.issued_at) })}
        {expiresAt && ` ${t("profile.validUntil", { date: schoolDate(expiresAt) })}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <CertificatePdfStatus certificate={certificate} />
        <CopyButton
          value={certificate.verification_url}
          label={t("registry.copyLinkNamed", { serial })}
        />
      </div>
    </li>
  );
}
