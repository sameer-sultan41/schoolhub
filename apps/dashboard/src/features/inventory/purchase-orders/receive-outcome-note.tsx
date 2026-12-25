"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import type { ReceiveOutcome } from "./use-receive-outcome";

export type ReceiveNote =
  "unanswered" | "retry" | "checking" | "checkFailed" | "recorded" | "unsure";

export interface ReceiveFormState {
  /** The form still holds the very delivery it sent, so sending it again records it once. */
  isRetry: boolean;
  /** This dialog's own request is out. */
  isPending: boolean;
  /** Goods were received on the order since the form took its quantities. */
  hasMoved: boolean;
}

/** What the form has to say about an earlier delivery, if anything. */
export function receiveNote(
  { attempt, orderRead }: Pick<ReceiveOutcome, "attempt" | "orderRead">,
  { isRetry, isPending, hasMoved }: ReceiveFormState,
): ReceiveNote | null {
  if (attempt === "pending") return isPending ? null : "unanswered";
  if (attempt === "unknown" && isRetry) return "retry";
  if (orderRead !== "current") return orderRead === "failed" ? "checkFailed" : "checking";
  if (attempt === "unknown") return hasMoved ? "recorded" : "unsure";
  return null;
}

/** Whether the form may be sent: only a retry, or one written after the order was read again. */
export function canSendDelivery(note: ReceiveNote | null): boolean {
  return note === null || note === "retry" || note === "unsure";
}

export function ReceiveOutcomeNote({ note, onCheck }: { note: ReceiveNote; onCheck: () => void }) {
  const t = useTranslations("inventory.purchaseOrders.receive.outcome");
  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription className="space-y-2">
        <p>{t(note)}</p>
        {note === "checkFailed" && (
          <Button type="button" variant="outline" size="sm" onClick={onCheck}>
            {t("checkAgain")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
