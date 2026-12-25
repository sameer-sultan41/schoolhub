"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

/** Ends the one-member view of the loans or fines that a link from Members opens. */
export function ClearMemberFilter({ onClear }: { onClear: () => void }) {
  const t = useTranslations("library");
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClear}>
      {t("filters.allMembers")}
    </Button>
  );
}
