"use client";

import { useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

export function EditorSkeleton() {
  const t = useTranslations("common");
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{t("loading")}</span>
      <Skeleton className="h-10 w-72" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
