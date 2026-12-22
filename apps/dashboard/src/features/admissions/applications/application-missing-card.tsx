"use client";

import { useTranslations } from "next-intl";

import { DOCUMENT_TYPE_LABEL_KEY } from "@/features/admissions/admissions-labels";
import { enumLabel } from "@/lib/enum-label";
import { humanizeSnakeCase } from "@/lib/helpers";
import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import type { AdmissionDocumentType } from "@/services/modules/admissions/application-documents/application-documents-type";
import type { MissingItem } from "@/services/modules/admissions/applications/applications-helper";

/** What an application still lacks before a decision may be drafted. */
function isDocumentType(value: string): value is AdmissionDocumentType {
  return (ADMISSION_DOCUMENT_TYPES as readonly string[]).includes(value);
}

export function ApplicationMissingCard({ items }: { items: readonly MissingItem[] }) {
  const t = useTranslations("admissions");
  const label = (item: MissingItem): string => {
    if (item.kind === "field") {
      const key = `applications.fields.${item.key}`;
      return t.has(key) ? t(key) : humanizeSnakeCase(item.key);
    }
    if (item.kind === "answer") return item.label;
    return t("applications.missing.document", {
      type: isDocumentType(item.documentType)
        ? enumLabel(t, DOCUMENT_TYPE_LABEL_KEY, item.documentType)
        : humanizeSnakeCase(item.documentType),
    });
  };

  return (
    <section aria-label={t("applications.missing.title")} className="pb-4">
      <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
        <p className="font-medium">{t("applications.missing.title")}</p>
        <ul className="mt-2 list-inside list-disc">
          {items.map((item) => (
            <li key={`${item.kind}:${item.kind === "document" ? item.documentType : item.key}`}>
              {label(item)}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
