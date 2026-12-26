"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { isOutcomeUnknown } from "./outcome-unknown";

/**
 * For a form whose create route takes no `Idempotency-Key`, so saving again after a lost answer may
 * add a second one. `onError` reads the lists again, and `mayExist` stays set once an answer to a new
 * record was lost.
 */
export function useMayExist(isNew: boolean) {
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [mayExist, setMayExist] = useState(false);

  return {
    mayExist,
    onError: (error: unknown) => {
      invalidateInventory();
      if (isNew && isOutcomeUnknown(error)) setMayExist(true);
    },
  };
}

export function MayExistNotice() {
  const t = useTranslations("inventory.form");
  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription>{t("mayExist")}</AlertDescription>
    </Alert>
  );
}
