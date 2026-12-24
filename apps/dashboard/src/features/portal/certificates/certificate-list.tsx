"use client";

import { useState } from "react";
import { Award } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import type { MyCertificate } from "@/services";
import { CancelRequestDialog } from "./cancel-request-dialog";
import { CertificateRow } from "./certificate-row";
import { useChildCertificates } from "./use-child-certificates";

export function CertificateList({ studentId }: { studentId: string }) {
  const t = useTranslations("portal.certificates");
  const query = useChildCertificates(studentId);
  const [cancelling, setCancelling] = useState<MyCertificate | null>(null);

  if (query.isPending) return <Skeleton className="h-24 w-full" />;
  // A failed reload keeps the list that is already shown (L170).
  if (!query.data) {
    return (
      <LoadErrorCard
        message={t("loadError")}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  const certificates = query.data;
  if (certificates.length === 0) {
    return <EmptyState icon={Award} title={t("emptyTitle")} description={t("emptyDescription")} />;
  }

  return (
    <>
      <Card>
        <CardContent>
          <ul className="divide-y divide-border" aria-label={t("title")}>
            {certificates.map((certificate) => (
              <CertificateRow
                key={certificate.id}
                certificate={certificate}
                onCancel={setCancelling}
              />
            ))}
          </ul>
        </CardContent>
      </Card>
      {cancelling && (
        <CancelRequestDialog
          certificate={cancelling}
          onClose={() => {
            setCancelling(null);
          }}
        />
      )}
    </>
  );
}
