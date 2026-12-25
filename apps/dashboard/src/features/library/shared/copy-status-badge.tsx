"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { BookCopyStatus } from "@/services";
import { COPY_STATUS_LABEL_KEY, COPY_STATUS_VARIANT } from "./copy-labels";

/** A copy's status as a theme-token badge with its label. */
export function CopyStatusBadge({ status }: { status: BookCopyStatus }) {
  const t = useTranslations("library");
  return (
    <Badge variant={enumBadge(COPY_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, COPY_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
