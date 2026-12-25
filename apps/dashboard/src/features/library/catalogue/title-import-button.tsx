"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Upload } from "lucide-react";

import { BulkImportDialog } from "@/components/bulk-import-dialog";
import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { Services } from "@/services";
import {
  TITLE_IMPORT_JOB_STORAGE_PREFIX,
  TITLE_IMPORT_OPTIONAL_COLUMNS,
  TITLE_IMPORT_REQUIRED_COLUMNS,
} from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

/** Imports titles and their copies from a file, through the shared bulk-import dialog. The dialog
 * stays mounted, so a running import reconnects when it is reopened. */
export function TitleImportButton() {
  const t = useTranslations("library");
  const [open, setOpen] = useState(false);
  const { canImport } = useBookPermissions();
  if (!canImport) return null;

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Upload aria-hidden="true" />
        {t("import.action")}
      </Button>
      <BulkImportDialog
        open={open}
        onOpenChange={setOpen}
        module={LIBRARY_QUERY_MODULE}
        title={t("import.title")}
        description={t("import.description")}
        requiredColumns={TITLE_IMPORT_REQUIRED_COLUMNS}
        optionalColumns={TITLE_IMPORT_OPTIONAL_COLUMNS}
        storageKeyPrefix={TITLE_IMPORT_JOB_STORAGE_PREFIX}
        start={Services.bookTitles.triggerTitleImport}
      />
    </>
  );
}
