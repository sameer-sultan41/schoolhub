"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { CertificateTemplateStatus } from "@/services";

const STATUS_KEYS: Record<CertificateTemplateStatus, string> = {
  draft: "draft",
  active: "active",
  superseded: "superseded",
  deactivated: "deactivated",
};
type StatusVariant = "success" | "warning" | "secondary" | "outline";
const STATUS_VARIANTS: Record<CertificateTemplateStatus, StatusVariant> = {
  draft: "warning",
  active: "success",
  superseded: "secondary",
  deactivated: "outline",
};

export function TemplateStatusBadge({ status }: { status: CertificateTemplateStatus }) {
  const t = useTranslations("certificates.templates.status");
  return (
    <Badge variant={enumBadge(STATUS_VARIANTS, status, "outline")} appearance="light" size="sm">
      {enumLabel(t, STATUS_KEYS, status)}
    </Badge>
  );
}
