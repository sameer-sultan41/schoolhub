"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";

export type EnumBadgeVariant = "success" | "info" | "destructive" | "warning" | "secondary";

export interface EnumBadgeProps<T extends string> {
  value: T;
  /** Exhaustive maps: a value's message key in `library`, and its badge variant. */
  labels: Readonly<Record<T, string>>;
  variants: Readonly<Record<T, EnumBadgeVariant>>;
}

/** A loan's, member's or fine's status as a theme-token badge with its label. */
export function EnumBadge<T extends string>({ value, labels, variants }: EnumBadgeProps<T>) {
  const t = useTranslations("library");
  return (
    <Badge variant={enumBadge(variants, value, "secondary")} appearance="light">
      {enumLabel(t, labels, value)}
    </Badge>
  );
}
