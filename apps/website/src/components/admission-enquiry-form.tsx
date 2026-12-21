"use client";

import { Alert, AlertDescription, Button, Input, Label, Textarea } from "@schoolhub/ui";
import { useRef, useState } from "react";
import { describeFailure } from "@/lib/admissions-errors";
import { admissionsApi, HONEYPOT_FIELD } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";
import { Turnstile, type TurnstileHandle } from "./turnstile";

const NAME_MAX = 150;
const PHONE_MAX = 30;
const EMAIL_MAX = 254;
const MESSAGE_MAX = 2000;

type Status = "idle" | "submitting" | "sent" | "error";

function textField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The admissions enquiry ("tell me more"): posted from the browser behind Turnstile, with the
 * widget's token in the `CF-Turnstile-Response` header and the honeypot in the body.
 */
export function AdmissionEnquiryForm({
  apiOrigin,
  siteKey,
  tenantSlug,
}: {
  apiOrigin: string;
  siteKey: string;
  tenantSlug: string;
}) {
  const copy = COPY.admissions.enquiry;
  const [status, setStatus] = useState<Status>("idle");
  const [token, setToken] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  // Kept while a request got no answer, dropped once the API answered (see describeFailure).
  const idempotencyKey = useRef<string | null>(null);

  async function onSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    setStatus("submitting");
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      await admissionsApi(apiOrigin, tenantSlug).createEnquiry(
        {
          enquirer_name: textField(form, "enquirer_name"),
          phone: textField(form, "phone"),
          email: textField(form, "email"),
          child_name: textField(form, "child_name"),
          message: textField(form, "message"),
          [HONEYPOT_FIELD]: textField(form, HONEYPOT_FIELD),
        },
        { captchaToken: token, idempotencyKey: idempotencyKey.current },
      );
      idempotencyKey.current = null;
      setStatus("sent");
    } catch (error) {
      if (describeFailure(error).answered) idempotencyKey.current = null;
      setStatus("error");
      // The API has spent this token whatever the outcome.
      turnstile.current?.reset();
    }
  }

  if (status === "sent") {
    return (
      <Alert variant="success" role="status">
        <AlertDescription>{copy.sent}</AlertDescription>
      </Alert>
    );
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="admission-enquiry-name">{copy.name}</Label>
        <Input
          id="admission-enquiry-name"
          name="enquirer_name"
          required
          maxLength={NAME_MAX}
          autoComplete="name"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="admission-enquiry-phone">{copy.phone}</Label>
        <Input
          id="admission-enquiry-phone"
          name="phone"
          type="tel"
          required
          maxLength={PHONE_MAX}
          autoComplete="tel"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="admission-enquiry-email">{copy.email}</Label>
        <Input
          id="admission-enquiry-email"
          name="email"
          type="email"
          maxLength={EMAIL_MAX}
          autoComplete="email"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="admission-enquiry-child">{copy.childName}</Label>
        <Input id="admission-enquiry-child" name="child_name" maxLength={NAME_MAX} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="admission-enquiry-message">{copy.message}</Label>
        <Textarea id="admission-enquiry-message" name="message" rows={4} maxLength={MESSAGE_MAX} />
      </div>

      {/* Honeypot: hidden from sight, the tab order and assistive technology; people leave it empty. */}
      <div aria-hidden="true" className="sr-only">
        <label htmlFor="admission-enquiry-company-website">{COPY.form.honeypotLabel}</label>
        <input
          id="admission-enquiry-company-website"
          name={HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
        />
      </div>

      <Turnstile ref={turnstile} siteKey={siteKey} action="admissions-enquiry" onToken={setToken} />

      {status === "error" ? (
        <Alert variant="destructive">
          <AlertDescription>{COPY.admissions.errors.generic}</AlertDescription>
        </Alert>
      ) : null}

      <Button
        type="submit"
        disabled={!token}
        isLoading={status === "submitting"}
        loadingLabel={copy.sending}
      >
        {copy.submit}
      </Button>
    </form>
  );
}
