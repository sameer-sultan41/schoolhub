"use client";

import { useTranslations } from "next-intl";
import { Alert, Button } from "@schoolhub/ui";

/** The academic sessions could not be read, with a way to ask again. */
export function SessionsLoadError({ refetch }: { refetch: () => Promise<unknown> }) {
  const t = useTranslations("transport.ride");
  const tCommon = useTranslations("common");

  return (
    <Alert variant="destructive" appearance="light">
      <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
        <p>{t("sessionsLoadError")}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </div>
    </Alert>
  );
}
