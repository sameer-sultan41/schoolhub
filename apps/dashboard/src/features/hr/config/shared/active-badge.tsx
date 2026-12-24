"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

/** A configuration record's Active / Inactive badge. */
export function ActiveBadge({ isActive }: { isActive: boolean | undefined }) {
  const t = useTranslations("hr");
  return isActive === false ? (
    <Badge variant="secondary" appearance="light">
      <BadgeDot />
      {t("config.inactive")}
    </Badge>
  ) : (
    <Badge variant="success" appearance="light">
      <BadgeDot />
      {t("config.active")}
    </Badge>
  );
}
