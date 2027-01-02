"use client";

import {
  DeleteRecordDialog,
  type DeleteRecordDialogProps,
} from "@/components/delete-record-dialog";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export type DeleteLibraryRecordDialogProps = Pick<
  DeleteRecordDialogProps,
  "onOpenChange" | "name" | "description" | "remove"
>;

/** Deletes one title or category. The server refuses one still in use with a 409. */
export function DeleteLibraryRecordDialog(props: DeleteLibraryRecordDialogProps) {
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  return <DeleteRecordDialog {...props} onDeleted={invalidate} describeError={conflictMessage} />;
}
