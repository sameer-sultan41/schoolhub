"use client";

import { useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import { EMPTY_VALUE } from "@/lib/constants";

export interface CategoryNameProps {
  id: string | null | undefined;
  /** Category id -> its full path. */
  paths: ReadonlyMap<string, string>;
  /** True while the categories are being read. */
  isPending: boolean;
}

/** A category's path. A dash means only "no category": one whose name isn't known says so. */
export function CategoryName({ id, paths, isPending }: CategoryNameProps) {
  const t = useTranslations("library");

  if (!id) return EMPTY_VALUE;
  const path = paths.get(id);
  if (path) return <bdi>{path}</bdi>;
  if (isPending) return <Skeleton className="h-4 w-24" />;
  return <span className="text-muted-foreground">{t("categories.nameUnavailable")}</span>;
}
