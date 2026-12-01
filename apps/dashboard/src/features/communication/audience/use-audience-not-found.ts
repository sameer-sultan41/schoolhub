"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";

import { ApiError } from "@/services";

/**
 * A form's `describeError` for a 404 on save: the server refuses a class, section or campus from
 * another school as not found (§11, G5), and the record itself may have gone; the generic
 * "could not find" names neither. `undefined` for any other failure.
 */
export function useAudienceNotFound(): (error: unknown) => string | undefined {
  const t = useTranslations("communication.audience");
  return useCallback(
    (error: unknown) => (error instanceof ApiError && error.isNotFound ? t("notFound") : undefined),
    [t],
  );
}
