"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import type { BookTitleAskFilters } from "@/services";

export interface AskFiltersProps {
  filters: BookTitleAskFilters;
  categoryPaths: ReadonlyMap<string, string>;
}

/** The filters a question was read as, in words, so a wrong reading is easy to spot. */
export function AskFilters({ filters, categoryPaths }: AskFiltersProps) {
  const t = useTranslations("library.ask.filters");
  const readings: { key: string; text: string }[] = [];
  if (filters.search) readings.push({ key: "search", text: t("search", { text: filters.search }) });
  if (filters.category_id) {
    const name = categoryPaths.get(filters.category_id);
    readings.push({
      key: "category",
      text: name === undefined ? t("unknownCategory") : t("category", { name }),
    });
  }
  if (filters.language) {
    readings.push({ key: "language", text: t("language", { language: filters.language }) });
  }
  if (filters.available !== null) {
    readings.push({
      key: "available",
      text: t(filters.available ? "available" : "unavailable"),
    });
  }

  if (readings.length === 0) return <p className="text-sm text-foreground">{t("none")}</p>;
  return (
    <ul aria-label={t("label")} className="flex flex-wrap items-center gap-2.5">
      {readings.map(({ key, text }) => (
        <li key={key} className="max-w-full">
          <Badge variant="secondary" className="h-auto max-w-full break-words whitespace-normal">
            <bdi>{text}</bdi>
          </Badge>
        </li>
      ))}
    </ul>
  );
}
