"use client";

import { Alert, AlertDescription, Button, Input, Label } from "@schoolhub/ui";
import { useRef, useState } from "react";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { EMAIL_MAX } from "@/lib/admissions-limits";
import type { AdmissionsApi } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";

const copy = COPY.admissions.track;
// The API's own caps (`PublicRequestLinkSerializer`).
const APPLICATION_NO_MAX = 30;

/**
 * "Email me my link". The answer is the same whatever happened (a match, no match, a throttle, a
 * network failure), so the form can never be used to learn which application numbers and emails
 * exist (admissions D5).
 */
export function RequestLinkForm({ api, siteKey }: { api: AdmissionsApi; siteKey: string }) {
  const [applicationNo, setApplicationNo] = useState("");
  const [email, setEmail] = useState("");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const turnstile = useRef<TurnstileHandle>(null);

  async function onSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!captcha) return;
    setSending(true);
    try {
      await api.requestLink(
        { application_no: applicationNo.trim(), guardian_email: email.trim() },
        captcha,
      );
    } catch {
      // Deliberately the same outcome as success.
    }
    setSending(false);
    setSent(true);
    // The API has spent the token whatever the outcome.
    setCaptcha(null);
    turnstile.current?.reset();
  }

  return (
    <section className="space-y-3">
      <h2 className="font-heading text-lg font-semibold text-foreground">{copy.requestHeading}</h2>
      <p className="text-sm text-muted-foreground">{copy.requestIntro}</p>
      <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="request-application-no">{copy.requestApplicationNo}</Label>
          <Input
            id="request-application-no"
            required
            maxLength={APPLICATION_NO_MAX}
            value={applicationNo}
            onChange={(event) => {
              setApplicationNo(event.target.value);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="request-email">{copy.requestEmail}</Label>
          <Input
            id="request-email"
            type="email"
            required
            maxLength={EMAIL_MAX}
            autoComplete="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
        </div>
        <Turnstile
          ref={turnstile}
          siteKey={siteKey}
          action="admissions-request-link"
          onToken={setCaptcha}
        />
        <Button
          type="submit"
          disabled={!captcha}
          isLoading={sending}
          loadingLabel={copy.requestSending}
        >
          {copy.requestSubmit}
        </Button>
      </form>
      {sent ? (
        <Alert variant="success" role="status">
          <AlertDescription>{copy.sentNotice}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
