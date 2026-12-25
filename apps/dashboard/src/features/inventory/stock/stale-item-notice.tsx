"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertContent, Button } from "@schoolhub/ui";

/** Says that the item shown could not be read again, with a retry; nothing after a good read. */
export function StaleItemNotice({ query }: { query: Pick<UseQueryResult, "isError" | "refetch"> }) {
  const t = useTranslations("inventory.stock");
  const tCommon = useTranslations("common");
  if (!query.isError) return null;

  return (
    <Alert variant="warning" appearance="light">
      <AlertContent>
        <p>{t("page.notRefreshed")}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void query.refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </AlertContent>
    </Alert>
  );
}
