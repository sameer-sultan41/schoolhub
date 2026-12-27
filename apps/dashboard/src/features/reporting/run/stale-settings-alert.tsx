"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

export interface StaleSettingsAlertProps {
  /** Drops the settings and moves the focus on: this alert goes away with them. */
  onClear: () => void;
}

/** The link or saved report sets something the report no longer has, so no control can show it. */
export function StaleSettingsAlert({ onClear }: StaleSettingsAlertProps) {
  const t = useTranslations("reporting.runner");
  return (
    <Alert variant="warning" appearance="light">
      <AlertContent>
        <AlertTitle>{t("staleTitle")}</AlertTitle>
        <AlertDescription>{t("staleDescription")}</AlertDescription>
        <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={onClear}>
          {t("staleClear")}
        </Button>
      </AlertContent>
    </Alert>
  );
}
