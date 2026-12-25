"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { BOOK_KEYS } from "@/features/library/library-permissions";
import { TitleFormDialog } from "./title-form-dialog";
import { TitleImportButton } from "./title-import-button";
import { TitlesTable } from "./titles-table";

/** `/library/catalogue`: the title directory with its dialogs and detail sheet. The table reads
 * the URL (`useSearchParams`), so it sits in a Suspense boundary. */
export function CatalogueSection() {
  const t = useTranslations("library");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("catalogue.title")}
        description={t("catalogue.summary")}
        addLabel={t("catalogue.actions.create")}
        createKey={BOOK_KEYS.create}
        readKey={BOOK_KEYS.view}
        renderAddDialog={(onOpenChange) => <TitleFormDialog onOpenChange={onOpenChange} />}
        extraActions={<TitleImportButton />}
      />
      <Suspense>
        <TitlesTable />
      </Suspense>
    </div>
  );
}
