"use client";

import { useState } from "react";
import type { PermissionKey } from "@schoolhub/types";
import { Button } from "@schoolhub/ui";
import { Upload } from "lucide-react";

import { BulkImportDialog, type BulkImportDialogProps } from "@/components/bulk-import-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface SpreadsheetImportButtonProps<TColumn extends string> extends Pick<
  BulkImportDialogProps,
  "title" | "description" | "partialNote" | "storageKeyPrefix" | "start"
> {
  /** The import's own key; without it there is no button. */
  permission: PermissionKey;
  label: string;
  requiredColumns: readonly TColumn[];
  optionalColumns: readonly TColumn[];
  /** What goes in a column. */
  describeColumn: (column: TColumn) => string;
}

/** An inventory register's Import: the shared dialog, with what goes in each column. It stays
 * mounted, so a running import reconnects when the dialog is reopened. */
export function SpreadsheetImportButton<TColumn extends string>({
  permission,
  label,
  requiredColumns,
  optionalColumns,
  describeColumn,
  ...dialog
}: SpreadsheetImportButtonProps<TColumn>) {
  const { data: user } = useCurrentUser();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [isOpen, setIsOpen] = useState(false);

  if (!hasPermission(user, permission)) return null;

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <Upload aria-hidden="true" />
        {label}
      </Button>
      <BulkImportDialog
        {...dialog}
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          // A failed import may have created its first rows, which the dialog does not refresh for.
          if (!open) invalidateInventory();
        }}
        module={INVENTORY_QUERY_MODULE}
        requiredColumns={requiredColumns}
        optionalColumns={optionalColumns}
        renderFields={() => (
          <dl className="space-y-1 text-sm">
            {[...requiredColumns, ...optionalColumns].map((column) => (
              <div key={column} className="flex flex-wrap gap-x-2">
                <dt className="font-medium text-foreground">
                  <bdi>{column}</bdi>
                </dt>
                <dd className="text-muted-foreground">{describeColumn(column)}</dd>
              </div>
            ))}
          </dl>
        )}
      />
    </>
  );
}
