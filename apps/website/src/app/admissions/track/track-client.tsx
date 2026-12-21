"use client";

export interface TrackClientProps {
  apiOrigin: string;
  /** The runtime `TURNSTILE_SITE_KEY`; empty means the widget's fake mode. */
  siteKey: string;
  tenantSlug: string;
}

export function TrackClient(_props: TrackClientProps) {
  return null;
}
