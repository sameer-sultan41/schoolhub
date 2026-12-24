"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { AssetFormDialog } from "./asset-form-dialog";
import { AssetImportButton } from "./asset-import-button";

/** Title, Import (`inventory.asset.import`) and "New asset" (`inventory.asset.create`). */
export function AssetsToolbar() {
  const t = useTranslations("inventory.assets");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.asset.create"
      renderAddDialog={(onOpenChange) => <AssetFormDialog open onOpenChange={onOpenChange} />}
    >
      <AssetImportButton />
    </SectionToolbar>
  );
}
