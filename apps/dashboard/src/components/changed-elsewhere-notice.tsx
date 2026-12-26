"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

/** Asks whether to take a record's changes made elsewhere, which drops the user's own. */
export function ChangedElsewhereNotice({
  message,
  onLoad,
  disabled = false,
}: {
  message: string;
  onLoad: () => void;
  disabled?: boolean;
}) {
  const tCommon = useTranslations("common");

  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        {message}
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onLoad}>
          {tCommon("loadChanges")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
