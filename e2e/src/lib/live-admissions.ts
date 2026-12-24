import { randomUUID } from "node:crypto";
import { env } from "@/env";

/**
 * The anonymous admissions API (admissions.md §16 "Public routes", ADR-0043) as the live
 * lane calls it: raw `fetch`, no session, the school named by `X-Tenant-Slug`, and the
 * dev stack's fake CAPTCHA (`CAPTCHA_PROVIDER = "fake"`).
 */

export interface UploadSlot {
  upload_id: string;
  upload: { url: string; fields: Record<string, string>; expires_at: string };
}

const PUBLIC = `${env.API_BASE_URL}/public/admissions`;
const REQUEST_ID = "00000000-0000-4000-8000-0000000000d3";

/** Today plus `offset` days, as an ISO date. */
export function day(offset: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** What the fake verifier accepts for `action` on `slug`'s platform subdomain. */
export function captchaToken(action: string, slug: string): string {
  return `pass:${action}@${slug}.${env.PLATFORM_DOMAIN}`;
}

export interface PublicCall {
  method?: string;
  slug?: string;
  token?: string;
  captchaAction?: string;
  body?: unknown;
}

/** A browser-less public call: no `Origin` (a mobile client sends none), so the slug alone
 * names the school. */
export async function publicCall(path: string, call: PublicCall = {}): Promise<Response> {
  const slug = call.slug ?? env.LIVE_TENANT_SLUG;
  const headers: Record<string, string> = {
    "X-Tenant-Slug": slug,
    "X-Request-ID": REQUEST_ID,
    "Idempotency-Key": randomUUID(),
  };
  if (call.token !== undefined) headers["X-Application-Token"] = call.token;
  if (call.captchaAction !== undefined) {
    headers["CF-Turnstile-Response"] = captchaToken(call.captchaAction, slug);
  }
  if (call.body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${PUBLIC}/${path}`, {
    method: call.method ?? (call.body === undefined ? "GET" : "POST"),
    headers,
    body: call.body === undefined ? undefined : JSON.stringify(call.body),
  });
}

/** The S3 POST the browser makes: every policy field, then the file as the last part. */
export async function postToStore(slot: UploadSlot, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const form = new FormData();
  for (const [name, value] of Object.entries(slot.upload.fields)) form.append(name, value);
  form.append("file", new Blob([bytes], { type }), "birth.pdf");
  return fetch(slot.upload.url, { method: "POST", body: form });
}
