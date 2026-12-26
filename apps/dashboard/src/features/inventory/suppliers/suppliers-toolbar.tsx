"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { SupplierFormDialog } from "./supplier-form-dialog";

/** Title and "New supplier" (`inventory.supplier.create`). */
export function SuppliersToolbar() {
  const t = useTranslations("inventory.suppliers");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.supplier.create"
      renderAddDialog={(onOpenChange) => <SupplierFormDialog open onOpenChange={onOpenChange} />}
    />
  );
}
