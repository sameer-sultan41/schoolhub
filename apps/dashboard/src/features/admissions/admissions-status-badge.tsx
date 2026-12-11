"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";

import type { StatusStyle } from "./admissions-labels";

export interface AdmissionsStatusBadgeProps<T extends string> {
  status: T;
  /** The enum's labels and variants (`admissions-labels.ts`), e.g. `CAMPAIGN_STATUS_STYLE`. */
  style: StatusStyle<T>;
}

/** A campaign's, enquiry's, lead's, application's, interview's or decision's status as a
 * theme-token badge with its label. A value the map does not know yet shows humanised. */
export function AdmissionsStatusBadge<T extends string>({
  status,
  style,
}: AdmissionsStatusBadgeProps<T>) {
  const t = useTranslations("admissions");
  const variant = enumBadge(style.variants, status, "secondary");
  return (
    <Badge variant={variant} appearance={variant === "outline" ? undefined : "light"}>
      {enumLabel(t, style.labels, status)}
    </Badge>
  );
}
