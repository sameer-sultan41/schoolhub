"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { MyCertificateState } from "@/services";

/** Each state's message key under `portal.certificates` (exhaustive, so a new one fails the build). */
const STATE_KEYS: Record<MyCertificateState, string> = {
  draft: "state.draft",
  pending_approval: "state.pending_approval",
  approved: "state.approved",
  issued: "state.issued",
  rejected: "state.rejected",
  cancelled: "state.cancelled",
  revoked: "state.revoked",
};
type StateVariant = "secondary" | "warning" | "info" | "success" | "destructive" | "outline";
const STATE_VARIANTS: Record<MyCertificateState, StateVariant> = {
  draft: "secondary",
  pending_approval: "warning",
  approved: "info",
  issued: "success",
  rejected: "destructive",
  cancelled: "outline",
  revoked: "destructive",
};

export function CertificateStateBadge({ state }: { state: MyCertificateState }) {
  const t = useTranslations("portal.certificates");
  return (
    <Badge variant={enumBadge(STATE_VARIANTS, state, "outline")} appearance="light">
      {enumLabel(t, STATE_KEYS, state)}
    </Badge>
  );
}
