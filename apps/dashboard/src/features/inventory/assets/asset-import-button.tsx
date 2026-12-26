"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Upload } from "lucide-react";

import { BulkImportDialog } from "@/components/bulk-import-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { Services } from "@/services";
import {
  ASSET_IMPORT_JOB_STORAGE_PREFIX,
  ASSET_IMPORT_MAX_ROWS,
  ASSET_IMPORT_OPTIONAL_COLUMNS,
  ASSET_IMPORT_REQUIRED_COLUMNS,
} from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const IMPORT_COLUMNS = [...ASSET_IMPORT_REQUIRED_COLUMNS, ...ASSET_IMPORT_OPTIONAL_COLUMNS];

/** Import (`inventory.asset.import`): the shared dialog, with what goes in each column. It stays
 * mounted, so a running import reconnects when the dialog is reopened. */
export function AssetImportButton() {
  const t = useTranslations("inventory.assets.import");
  const { data: user } = useCurrentUser();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [isOpen, setIsOpen] = useState(false);

  if (!hasPermission(user, "inventory.asset.import")) return null;

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <Upload aria-hidden="true" />
        {t("open")}
      </Button>
      <BulkImportDialog
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          // A failed import may have created its first rows, which the dialog does not refresh for.
          if (!open) invalidateInventory();
        }}
        module={INVENTORY_QUERY_MODULE}
        title={t("title")}
        description={t("description", { max: ASSET_IMPORT_MAX_ROWS })}
        requiredColumns={ASSET_IMPORT_REQUIRED_COLUMNS}
        optionalColumns={ASSET_IMPORT_OPTIONAL_COLUMNS}
        storageKeyPrefix={ASSET_IMPORT_JOB_STORAGE_PREFIX}
        start={Services.assets.triggerAssetImport}
        partialNote={t("partialNote")}
        renderFields={() => (
          <dl className="space-y-1 text-sm">
            {IMPORT_COLUMNS.map((column) => (
              <div key={column} className="flex flex-wrap gap-x-2">
                <dt className="font-medium text-foreground">
                  <bdi>{column}</bdi>
                </dt>
                <dd className="text-muted-foreground">{t(`columns.${column}`)}</dd>
              </div>
            ))}
          </dl>
        )}
      />
    </>
  );
}
