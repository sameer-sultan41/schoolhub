"use client";

import { Alert, AlertDescription, Button, Input, Textarea } from "@schoolhub/ui";
import { useRef, useState } from "react";
import { describeFailure } from "@/lib/admissions-errors";
import { EMAIL_MAX, NAME_MAX, PHONE_MAX } from "@/lib/admissions-limits";
import { admissionsApi, HONEYPOT_FIELD } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";
import { errorProp, FieldShell } from "@/components/form-field";
import { Turnstile, type TurnstileHandle } from "./turnstile";

const MESSAGE_MAX = 2000;
const INPUTS = ["enquirer_name", "phone", "email", "child_name", "message"];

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
  const [errors, setErrors] = useState<Record<string, string>>({});
  // A refusal with no input of its own, or the generic message when there is no detail at all.
  const [formError, setFormError] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  // Kept while a request got no answer, dropped once the API answered (see describeFailure).
  const idempotencyKey = useRef<string | null>(null);

  async function onSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    setStatus("submitting");
    setErrors({});
    setFormError(null);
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
      const failure = describeFailure(error);
      if (failure.answered) idempotencyKey.current = null;
      const entries = Object.entries(failure.fields);
      const stray = entries.filter(([name]) => !INPUTS.includes(name)).map(([, text]) => text);
      setErrors(failure.fields);
      if (entries.length === 0) setFormError(COPY.admissions.errors.generic);
      else setFormError(stray.length > 0 ? stray.join(" ") : null);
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
      <FieldShell
        id="admission-enquiry-name"
        label={copy.name}
        {...errorProp(errors.enquirer_name)}
      >
        {(aria) => (
          <Input
            id="admission-enquiry-name"
            name="enquirer_name"
            required
            maxLength={NAME_MAX}
            autoComplete="name"
            {...aria}
          />
        )}
      </FieldShell>
      <FieldShell id="admission-enquiry-phone" label={copy.phone} {...errorProp(errors.phone)}>
        {(aria) => (
          <Input
            id="admission-enquiry-phone"
            name="phone"
            type="tel"
            required
            maxLength={PHONE_MAX}
            autoComplete="tel"
            {...aria}
          />
        )}
      </FieldShell>
      <FieldShell id="admission-enquiry-email" label={copy.email} {...errorProp(errors.email)}>
        {(aria) => (
          <Input
            id="admission-enquiry-email"
            name="email"
            type="email"
            maxLength={EMAIL_MAX}
            autoComplete="email"
            {...aria}
          />
        )}
      </FieldShell>
      <FieldShell
        id="admission-enquiry-child"
        label={copy.childName}
        {...errorProp(errors.child_name)}
      >
        {(aria) => (
          <Input id="admission-enquiry-child" name="child_name" maxLength={NAME_MAX} {...aria} />
        )}
      </FieldShell>
      <FieldShell
        id="admission-enquiry-message"
        label={copy.message}
        {...errorProp(errors.message)}
      >
        {(aria) => (
          <Textarea
            id="admission-enquiry-message"
            name="message"
            rows={4}
            maxLength={MESSAGE_MAX}
            {...aria}
          />
        )}
      </FieldShell>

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

      {status === "error" && formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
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
