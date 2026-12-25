"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { CertificateDocumentRow, CertificateDocumentStatus } from "@/services";

const STATUS_KEYS: Record<CertificateDocumentStatus, string> = {
  draft: "draft",
  pending_approval: "pending_approval",
  approved: "approved",
  issued: "issued",
  rejected: "rejected",
  cancelled: "cancelled",
};
type StatusVariant = "secondary" | "warning" | "info" | "success" | "destructive" | "outline";
const STATUS_VARIANTS: Record<CertificateDocumentStatus, StatusVariant> = {
  draft: "secondary",
  pending_approval: "warning",
  approved: "info",
  issued: "success",
  rejected: "destructive",
  cancelled: "outline",
};

export function useDocumentStatusLabel() {
  const t = useTranslations("certificates.documents.status");
  return useCallback((status: CertificateDocumentStatus) => enumLabel(t, STATUS_KEYS, status), [t]);
}

function DocumentStatusBadge({ status }: { status: CertificateDocumentStatus }) {
  const label = useDocumentStatusLabel();
  return (
    <Badge variant={enumBadge(STATUS_VARIANTS, status, "outline")} appearance="light" size="sm">
      {label(status)}
    </Badge>
  );
}

/** A document's status, whether a family asked for it, and how many fields a draft still needs. */
export function DocumentStateBadges({ document }: { document: CertificateDocumentRow }) {
  const t = useTranslations("certificates.documents");
  const missing = document.status === "draft" ? document.missing_fields.length : 0;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <DocumentStatusBadge status={document.status} />
      {document.requested_in_portal && (
        <Badge variant="primary" appearance="light" size="sm">
          {t("requestedInPortal")}
        </Badge>
      )}
      {missing > 0 && (
        <Badge variant="warning" appearance="outline" size="sm">
          {t("missing.badge", { count: missing })}
        </Badge>
      )}
    </div>
  );
}
