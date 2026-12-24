"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Upload } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { BulkImportDialog } from "@/components/bulk-import-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { Services } from "@/services";
import {
  LEAD_IMPORT_JOB_STORAGE_PREFIX,
  LEAD_IMPORT_OPTIONAL_COLUMNS,
  LEAD_IMPORT_REQUIRED_COLUMNS,
} from "@/services/modules/admissions/leads/leads-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

/**
 * Title and Import (`admissions.lead.create`, the key the import endpoint takes). The import is
 * the shared bulk-import dialog: a file, a background job, then the per-row result. It stays
 * mounted, so a running import reconnects when the dialog is reopened.
 */
export function LeadsToolbar() {
  const [importOpen, setImportOpen] = useState(false);
  const t = useTranslations("admissions.leads");
  const { data: currentUser } = useCurrentUser();
  const canImport = hasPermission(currentUser, "admissions.lead.create");

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
        {canImport && (
          <ToolbarActions>
            <Button
              variant="outline"
              onClick={() => {
                setImportOpen(true);
              }}
            >
              <Upload aria-hidden="true" />
              {t("actions.import")}
            </Button>
          </ToolbarActions>
        )}
      </Toolbar>
      {canImport && (
        <BulkImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          module={ADMISSIONS_QUERY_MODULE}
          title={t("import.title")}
          description={t("import.description")}
          requiredColumns={LEAD_IMPORT_REQUIRED_COLUMNS}
          optionalColumns={LEAD_IMPORT_OPTIONAL_COLUMNS}
          storageKeyPrefix={LEAD_IMPORT_JOB_STORAGE_PREFIX}
          start={Services.leads.triggerLeadImport}
        />
      )}
    </>
  );
}
