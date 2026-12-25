"use client";

import { ReasonDialog, type ReasonDialogProps } from "@/components/reason-dialog";
import { rekeyFieldErrors } from "@/lib/error-message";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const NOTE_FIELDS = ["reason"] as const;

/** A refusal that needs a note: the shared reason dialog, over the API's `decision_note`. */
export function NoteDialog({
  action,
  ...props
}: Omit<
  ReasonDialogProps,
  "open" | "queryModule" | "knownFields" | "refreshOnRefusal" | "onError"
>) {
  return (
    <ReasonDialog
      {...props}
      open
      // The note may be stored although its answer was lost.
      refreshOnRefusal
      queryModule={INVENTORY_QUERY_MODULE}
      knownFields={NOTE_FIELDS}
      action={async (note, idempotencyKey) => {
        try {
          return await action(note, idempotencyKey);
        } catch (error) {
          throw rekeyFieldErrors(error, (field) =>
            field === "decision_note" ? "reason" : undefined,
          );
        }
      }}
    />
  );
}
