"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

export interface StaleSettingsAlertProps {
  /** Said in place of the link's or saved report's own text. */
  texts?: { title: string; description: string; clear: string };
  /** Drops the settings and moves the focus on: this alert goes away with them. */
  onClear: () => void;
}

/** The link, saved report or answer sets something the report does not have, so no control can
 * show it. */
export function StaleSettingsAlert({ texts, onClear }: StaleSettingsAlertProps) {
  const t = useTranslations("reporting.runner");
  return (
    <Alert variant="warning" appearance="light">
      <AlertContent>
        <AlertTitle>{texts?.title ?? t("staleTitle")}</AlertTitle>
        <AlertDescription>{texts?.description ?? t("staleDescription")}</AlertDescription>
        <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={onClear}>
          {texts?.clear ?? t("staleClear")}
        </Button>
      </AlertContent>
    </Alert>
  );
}
