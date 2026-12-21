"use client";

import { Button } from "@schoolhub/ui";
import { useState } from "react";
import { trackingHref } from "@/lib/application-token";
import { COPY } from "@/themes/default/copy";

const copy = COPY.admissions.apply;

/**
 * Shown once after a submit: the only time the private tracking link is displayed. It is an
 * absolute URL on the host the applicant is on, which is where the tracking page is served
 * (never a custom domain, D2b), so it can be copied and pasted anywhere.
 */
export function Confirmation({ applicationNo, token }: { applicationNo: string; token: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}${trackingHref(token)}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-4" role="status">
      <h3 className="font-heading text-xl font-semibold text-foreground">
        {copy.submittedHeading}
      </h3>
      <p>{copy.submittedNumber(applicationNo)}</p>
      <p>{copy.trackingIntro}</p>
      <p className="rounded-md border border-border bg-muted p-3 text-sm break-all text-foreground">
        {link}
      </p>
      <p className="text-sm text-muted-foreground">{copy.bookmark}</p>
      <p className="text-sm text-muted-foreground">{copy.phoneOnly}</p>
      <div className="flex flex-wrap gap-3">
        <a
          href={link}
          className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          {copy.openTracking}
        </a>
        <Button type="button" variant="outline" onClick={() => void copyLink()}>
          {copied ? copy.linkCopied : copy.copyLink}
        </Button>
      </div>
    </div>
  );
}
