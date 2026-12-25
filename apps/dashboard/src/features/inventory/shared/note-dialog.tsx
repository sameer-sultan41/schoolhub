"use client";

import { ReasonDialog, type ReasonDialogProps } from "@/features/fees/shared/reason-dialog";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { rekeyFieldErrors } from "@/lib/error-message";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const NOTE_FIELDS = ["reason"] as const;

/** A refusal that needs a note: the shared reason dialog, over the API's `decision_note`. */
export function NoteDialog({
  action,
  ...props
}: Omit<ReasonDialogProps, "open" | "queryModule" | "knownFields" | "onError">) {
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  return (
    <ReasonDialog
      {...props}
      open
      // The note may be stored although its answer was lost.
      onError={invalidateInventory}
      queryModule={INVENTORY_QUERY_MODULE}
      knownFields={NOTE_FIELDS}
      action={async (note) => {
        try {
          return await action(note);
        } catch (error) {
          throw rekeyFieldErrors(error, (field) =>
            field === "decision_note" ? "reason" : undefined,
          );
        }
      }}
    />
  );
}
