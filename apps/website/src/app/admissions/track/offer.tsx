"use client";

import { Alert, AlertDescription, Button } from "@schoolhub/ui";
import { useRef, useState } from "react";
import type { AdmissionsApi, PublicApplicationStatus } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";

const copy = COPY.admissions.track;

/** The decision, and for an accepted one the "confirm your place" action while the offer is open. */
export function Decision({
  application,
  token,
  api,
  format,
  onChanged,
}: {
  application: PublicApplicationStatus;
  token: string;
  api: AdmissionsApi;
  format: (iso: string) => string;
  onChanged: () => Promise<void>;
}) {
  const { decision } = application;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Read once on mount: the clock is impure, and a page left open past the deadline is refused by the API anyway.
  const [now] = useState(() => Date.now());
  // Kept across a retry that got no answer so a double click or a replay confirms once.
  const idempotencyKey = useRef<string | null>(null);
  if (!decision) return null;

  const confirmed = decision.offer_confirmed_at != null;
  const expiresAt = decision.offer_expires_at;
  const expired = expiresAt != null && new Date(expiresAt).getTime() <= now;
  // A withdrawn or lapsed application keeps its approved decision; only an accepted one can confirm.
  const open =
    decision.outcome === "accepted" && application.status === "accepted" && !confirmed && !expired;

  async function confirm() {
    setBusy(true);
    setFailed(false);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      await api.confirmOffer(token, idempotencyKey.current);
      idempotencyKey.current = null;
      await onChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <h2 className="font-heading text-lg font-semibold text-foreground">{copy.decisionHeading}</h2>
      <p>{copy.outcome[decision.outcome]}</p>
      {confirmed ? <p role="status">{copy.confirmed}</p> : null}
      {decision.outcome === "accepted" && !confirmed && expired ? <p>{copy.offerExpired}</p> : null}
      {open ? (
        <>
          {expiresAt ? (
            <p className="text-sm text-muted-foreground">{copy.offerBy(format(expiresAt))}</p>
          ) : null}
          <Button
            type="button"
            onClick={() => void confirm()}
            isLoading={busy}
            loadingLabel={copy.confirming}
          >
            {copy.confirmOffer}
          </Button>
        </>
      ) : null}
      {failed ? (
        <Alert variant="destructive">
          <AlertDescription>{copy.confirmFailed}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
