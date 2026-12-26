"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import type { ReceiveOutcome } from "./use-receive-outcome";

export type ReceiveNote =
  | "unanswered"
  | "retry"
  | "checking"
  | "checkFailed"
  | "recorded"
  | "recordedLate"
  | "unsure"
  | "changed"
  | "over";

export interface ReceiveFormState {
  /** The form still holds the very delivery it sent, so sending it again records it once. */
  isRetry: boolean;
  /** This dialog's own request is out. */
  isPending: boolean;
  /** Goods were received on the order since the form took its quantities. */
  hasMoved: boolean;
  /** An earlier delivery was recorded after the user began to fill this form. */
  isOutdated: boolean;
  /** The last send was refused because the order had changed since the form took its quantities. */
  isChanged: boolean;
  /** The order takes a delivery at the step it is at now. */
  isReceivable: boolean;
}

/** What the form has to say about an earlier delivery, if anything. */
export function receiveNote(
  { attempt, orderRead }: Pick<ReceiveOutcome, "attempt" | "orderRead">,
  { isRetry, isPending, hasMoved, isOutdated, isChanged, isReceivable }: ReceiveFormState,
): ReceiveNote | null {
  if (attempt === "pending") return isPending ? null : "unanswered";
  if (attempt === "unknown" && isRetry) return "retry";
  if (orderRead !== "current") return orderRead === "failed" ? "checkFailed" : "checking";
  if (isChanged) return isReceivable ? "changed" : "over";
  if (attempt === "unknown") return hasMoved ? "recorded" : "unsure";
  return isOutdated ? "recordedLate" : null;
}

/** Only a retry, or a form the user can check against the order as it was read since. */
const SENDABLE_NOTES: readonly ReceiveNote[] = ["retry", "recordedLate", "unsure", "changed"];
export function canSendDelivery(note: ReceiveNote | null): boolean {
  return note === null || SENDABLE_NOTES.includes(note);
}

export function ReceiveOutcomeNote({ note, onCheck }: { note: ReceiveNote; onCheck: () => void }) {
  const t = useTranslations("inventory.purchaseOrders");
  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription className="space-y-2">
        <p>{t(note === "over" ? "changed.over" : `receive.outcome.${note}`)}</p>
        {note === "checkFailed" && (
          <Button type="button" variant="outline" size="sm" onClick={onCheck}>
            {t("receive.outcome.checkAgain")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
