"use client";

import { useTranslations } from "next-intl";

import { DOCUMENT_TYPE_LABEL_KEY } from "@/features/admissions/admissions-labels";
import { enumLabel } from "@/lib/enum-label";
import type { MissingItem } from "@/services/modules/admissions/applications/applications-helper";

/** What an application still lacks before a decision may be drafted. */
export function ApplicationMissingCard({ items }: { items: readonly MissingItem[] }) {
  const t = useTranslations("admissions");
  const label = (item: MissingItem): string => {
    if (item.kind === "field") return t(`applications.fields.${item.key}`);
    if (item.kind === "answer") return item.label;
    return t("applications.missing.document", {
      type: enumLabel(t, DOCUMENT_TYPE_LABEL_KEY, item.documentType),
    });
  };

  return (
    <section aria-label={t("applications.missing.title")} className="pb-4">
      <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
        <p className="font-medium">{t("applications.missing.title")}</p>
        <ul className="mt-2 list-inside list-disc">
          {items.map((item) => (
            <li key={item.kind === "document" ? item.documentType : item.key}>{label(item)}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
