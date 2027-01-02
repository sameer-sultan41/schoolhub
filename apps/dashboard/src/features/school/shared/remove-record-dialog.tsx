"use client";

import { useTranslations } from "next-intl";

import { DeleteRecordDialog } from "@/components/delete-record-dialog";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { SCHOOL_ORGANIZATION_QUERY_MODULE } from "@/services/modules/school-organization/school-organization-constant";

export interface RemoveRecordDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The record's name, shown in the title. */
  name: string;
  remove: () => Promise<unknown>;
  /** The body text; defaults to the structure records' "deactivate it instead" warning. */
  description?: string;
  /** Refreshes what the removal changes; defaults to the school-organization reads. */
  onRemoved?: () => void;
}

/**
 * Removes one campus, department, house, class, section, subject, holiday or designation. The server refuses
 * a record that other records still point at (`services.assert_deletable`, or
 * `assert_designation_deletable` in staff-management; a 422
 * naming them and saying to deactivate it instead). A holiday can't be deactivated, so it passes
 * its own `description`.
 */
export function RemoveRecordDialog({
  onOpenChange,
  name,
  remove,
  description,
  onRemoved,
}: RemoveRecordDialogProps) {
  const t = useTranslations("school");
  const invalidateSchool = useInvalidateModule(SCHOOL_ORGANIZATION_QUERY_MODULE);

  return (
    <DeleteRecordDialog
      onOpenChange={onOpenChange}
      name={name}
      description={description ?? t("remove.description")}
      remove={remove}
      onDeleted={onRemoved ?? invalidateSchool}
      labels={{
        title: t("remove.title", { name }),
        confirm: t("actions.remove"),
        deleted: t("remove.removed", { name }),
      }}
    />
  );
}
