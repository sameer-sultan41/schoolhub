"use client";

import { useTranslations } from "next-intl";

import { DeleteRecordDialog } from "@/components/delete-record-dialog";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError, Services } from "@/services";

export interface DeleteStaffDialogProps {
  onOpenChange: (open: boolean) => void;
  staffId: string;
  name: string;
  onDeleted?: () => void;
}

/** A plain `conflict` says what to settle first; any other code has its own `errors.*` text. */
function blockerMessage(error: unknown): string | undefined {
  return error instanceof ApiError && error.code === "conflict" ? error.message : undefined;
}

/** Deletes a staff record added by mistake. The server's 409 says what must be settled first. */
export function DeleteStaffDialog({
  onOpenChange,
  staffId,
  name,
  onDeleted,
}: DeleteStaffDialogProps) {
  const t = useTranslations("staff");
  const invalidateStaff = useInvalidateModule("staff");
  const invalidateDashboard = useInvalidateModule("dashboard");

  return (
    <DeleteRecordDialog
      onOpenChange={onOpenChange}
      name={name}
      description={t("delete.description", { name, exit: t("detail.exit") })}
      remove={() => Services.staff.deleteStaff(staffId)}
      onDeleted={() => {
        invalidateStaff();
        invalidateDashboard();
        onDeleted?.();
      }}
      describeError={blockerMessage}
    />
  );
}
