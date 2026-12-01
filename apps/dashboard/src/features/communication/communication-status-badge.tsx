"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";

import type { CommunicationBadgeVariant } from "./communication-labels";

export interface CommunicationStatusBadgeProps<T extends string> {
  status: T;
  /** The status's message key in the `communication` namespace (an exhaustive record). */
  labels: Readonly<Record<T, string>>;
  variants: Readonly<Record<T, CommunicationBadgeVariant>>;
}

/** An announcement's or notice's status as a theme-token badge with its label. */
export function CommunicationStatusBadge<T extends string>({
  status,
  labels,
  variants,
}: CommunicationStatusBadgeProps<T>) {
  const t = useTranslations("communication");
  const variant = enumBadge(variants, status, "secondary");
  return (
    <Badge variant={variant} appearance={variant === "outline" ? undefined : "light"}>
      {enumLabel(t, labels, status)}
    </Badge>
  );
}
