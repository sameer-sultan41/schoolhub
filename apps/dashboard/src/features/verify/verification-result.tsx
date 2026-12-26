"use client";

import type { ReactNode } from "react";
import { cn } from "@schoolhub/ui";
import {
  BadgeCheck,
  Ban,
  CalendarX,
  CloudOff,
  Hourglass,
  type LucideIcon,
  SearchX,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { formatDate } from "@/lib/helpers";
import type { CertificateVerificationOutcome, PublicCertificate } from "@/services";

/** Colour only repeats what the icon and the heading's first words already say. */
const LOOK: Record<
  CertificateVerificationOutcome,
  { icon: LucideIcon; border: string; seal: string }
> = {
  valid: {
    icon: BadgeCheck,
    border: "border-success",
    seal: "bg-success text-success-foreground",
  },
  expired: {
    icon: CalendarX,
    border: "border-warning",
    seal: "bg-warning text-warning-foreground",
  },
  revoked: {
    icon: Ban,
    border: "border-destructive",
    seal: "bg-destructive text-destructive-foreground",
  },
  not_found: {
    icon: SearchX,
    border: "border-destructive",
    seal: "bg-destructive text-destructive-foreground",
  },
  too_many: { icon: Hourglass, border: "border-border", seal: "bg-muted text-foreground" },
  unavailable: { icon: CloudOff, border: "border-border", seal: "bg-muted text-foreground" },
};

interface VerificationResultProps {
  outcome: CertificateVerificationOutcome;
  /** Absent when there is no certificate to describe. */
  certificate?: PublicCertificate;
}

export function VerificationResult({ outcome, certificate }: VerificationResultProps) {
  const t = useTranslations("verify");
  const { icon: Icon, border, seal } = LOOK[outcome];
  return (
    <div className={cn("rounded-xl border-2 bg-card p-5 text-card-foreground", border)}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", seal)}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold">{t(`outcome.${outcome}.title`)}</h2>
          <p className="text-sm text-muted-foreground">{t(`outcome.${outcome}.text`)}</p>
        </div>
      </div>
      {certificate ? <CertificateFacts certificate={certificate} /> : null}
    </div>
  );
}

function CertificateFacts({ certificate }: { certificate: PublicCertificate }) {
  const t = useTranslations("verify.facts");
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  return (
    <dl className="mt-5 space-y-3 border-t border-border pt-4 text-sm">
      <Fact label={t("type")}>{categoryLabel(certificate.certificate_type)}</Fact>
      <Fact label={t("holder")}>
        {certificate.holder_name ? <bdi>{certificate.holder_name}</bdi> : t("noHolder")}
      </Fact>
      <Fact label={t("school")}>
        <bdi>{certificate.school_name}</bdi>
      </Fact>
      <Fact label={t("issuedOn")}>{formatDate(certificate.issued_on, locale)}</Fact>
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[10rem_1fr] sm:gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium break-words">{children}</dd>
    </div>
  );
}
