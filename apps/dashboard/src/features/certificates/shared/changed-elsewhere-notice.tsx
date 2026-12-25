"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

/** Asks whether to take a draft's changes made elsewhere, which drops the user's own. */
export function ChangedElsewhereNotice({
  onLoad,
  disabled = false,
}: {
  onLoad: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations("certificates.changedElsewhere");

  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        {t("notice")}
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onLoad}>
          {t("load")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
