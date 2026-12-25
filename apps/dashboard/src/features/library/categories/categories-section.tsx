"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { BOOK_KEYS } from "@/features/library/library-permissions";
import { CategoriesTable } from "./categories-table";
import { CategoryFormDialog } from "./category-form-dialog";

/** `/library/categories`: the category list with its add, edit and delete dialogs. The table reads
 * the URL (`useSearchParams`), so it sits in a Suspense boundary. */
export function CategoriesSection() {
  const t = useTranslations("library");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("categories.title")}
        description={t("categories.summary")}
        addLabel={t("categories.actions.create")}
        createKey={BOOK_KEYS.create}
        readKey={BOOK_KEYS.view}
        renderAddDialog={(onOpenChange) => <CategoryFormDialog onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <CategoriesTable />
      </Suspense>
    </div>
  );
}
