import { randomUUID } from "node:crypto";
import { buildLiveClass } from "@/data/live-factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { todaysSession } from "@/lib/live-attendance-register";

/**
 * Live API lane — no browser. See campuses.spec.ts's header for the shared rationale.
 *
 * The anonymous admissions API (admissions.md §16 "Public routes", ADR-0043) against the real
 * stack: the school resolved from `X-Tenant-Slug` with no session, the dev stack's **fake**
 * CAPTCHA (`CAPTCHA_PROVIDER = "fake"` accepts `pass:<action>@<slug>.<PLATFORM_DOMAIN>`), the
 * session token looked up by its hash under RLS, and a document posted straight to the
 * stack's S3-compatible store with the returned POST policy, then confirmed by a real HEAD.
 * What only a real stack can prove: the policy's exact-size pin is enforced by the store, a
 * confirm before the bytes arrive is 409 `upload_missing` and releases the slot, and this
 * school's token under the
 * other school's slug is the same 404 as a wrong token.
 *
 * Needs `module.admissions` on for both seeded schools (`seed_e2e_data`).
 *
 * Endpoints covered: `POST /admission-campaigns`, `POST /admission-campaigns/{id}:publish`,
 * `POST /public/admissions/applications`, `GET /public/admissions/application`,
 * `POST /public/admissions/application/documents`,
 * `POST /public/admissions/application/documents/{upload_id}:confirm`.
 */

interface Identified {
  id: string;
}

interface UploadSlot {
  upload_id: string;
  upload: { url: string; fields: Record<string, string>; expires_at: string };
}

const PUBLIC = `${env.API_BASE_URL}/public/admissions`;
const REQUEST_ID = "00000000-0000-4000-8000-0000000000d3";

function day(offset: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** What the fake verifier accepts for `action` on `slug`'s platform subdomain. */
function captchaToken(action: string, slug: string): string {
  return `pass:${action}@${slug}.${env.PLATFORM_DOMAIN}`;
}

interface PublicCall {
  method?: string;
  slug?: string;
  token?: string;
  captchaAction?: string;
  body?: unknown;
}

/** A browser-less public call: no `Origin` (a mobile client sends none), so the slug alone
 * names the school. */
async function publicCall(path: string, call: PublicCall = {}): Promise<Response> {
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
async function postToStore(slot: UploadSlot, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const form = new FormData();
  for (const [name, value] of Object.entries(slot.upload.fields)) form.append(name, value);
  form.append("file", new Blob([bytes], { type }), "birth.pdf");
  return fetch(slot.upload.url, { method: "POST", body: form });
}

test.describe("admissions public API (live API, fake CAPTCHA)", () => {
  test("apply, upload a document through the POST policy, confirm, and track it", async ({
    liveApiClient,
  }) => {
    // A run-unique campaign that asks for a birth certificate, published to the website. It
    // must be open today, so it sits in the seeded session containing today: sessions cannot
    // overlap, so a run-unique session is far in the future and could not hold it.
    const session = await todaysSession(liveApiClient);
    const schoolClass = (await liveApiClient.post("/classes", buildLiveClass())).data;
    const campaign = (
      await liveApiClient.post("/admission-campaigns", {
        name: `E2E intake ${randomUUID().slice(0, 8)}`,
        academic_session_id: session.id,
        target_class_ids: [(schoolClass as Identified).id],
        start_date: day(-2),
        end_date: day(30),
        required_documents: ["birth_certificate"],
      })
    ).data as Identified;
    await liveApiClient.post(`/admission-campaigns/${campaign.id}:publish`);

    const applied = await publicCall("applications", {
      captchaAction: "admissions-apply",
      body: {
        campaign_id: campaign.id,
        class_id: (schoolClass as Identified).id,
        applicant_name: "E2E Applicant",
        applicant_dob: "2020-05-01",
        guardian_name: "E2E Guardian",
        guardian_phone: "+92 300 1112233",
        form_data: {},
        submit: false,
      },
    });
    expect(applied.status).toBe(201);
    const issued = (await applied.json()) as { data: { token: string } };
    const token = issued.data.token;
    expect(token.length).toBeGreaterThanOrEqual(43);

    // Another school's slug with this token is the same 404 as a token that opens nothing.
    const elsewhere = await publicCall("application", { slug: env.LIVE_OTHER_TENANT_SLUG, token });
    const wrong = await publicCall("application", { token: "x".repeat(43) });
    expect(elsewhere.status).toBe(404);
    expect(wrong.status).toBe(404);
    expect(await elsewhere.text()).toBe(await wrong.text());

    // A slot and its policy, pinned to the declared size.
    const bytes = new TextEncoder().encode(`%PDF-1.4 e2e ${randomUUID()}\n`);
    const presign = async (): Promise<UploadSlot> => {
      const presigned = await publicCall("application/documents", {
        token,
        body: {
          document_type: "birth_certificate",
          original_name: "birth.pdf",
          mime_type: "application/pdf",
          size_bytes: bytes.length,
        },
      });
      expect(presigned.status).toBe(201);
      return ((await presigned.json()) as { data: UploadSlot }).data;
    };

    // Nothing at the key yet: a real HEAD finds nothing, and the slot is released.
    const abandoned = await presign();
    const abandonedPath = `application/documents/${abandoned.upload_id}:confirm`;
    const early = await publicCall(abandonedPath, { token, body: {} });
    expect(early.status).toBe(409);
    const earlyError = (await early.json()) as { error: { code: string } };
    expect(earlyError.error.code).toBe("upload_missing");
    expect((await publicCall(abandonedPath, { token, body: {} })).status).toBe(404);

    const slot = await presign();
    const confirmPath = `application/documents/${slot.upload_id}:confirm`;

    // The store refuses a body larger than the policy's exact size.
    const larger = new Uint8Array(bytes.length + 1);
    larger.set(bytes);
    expect((await postToStore(slot, larger, "application/pdf")).ok).toBe(false);

    // The declared bytes are accepted, and the confirm attaches a pending document.
    expect((await postToStore(slot, bytes, "application/pdf")).ok).toBe(true);
    const confirmed = await publicCall(confirmPath, { token, body: {} });
    expect(confirmed.status).toBe(200);
    const document = (await confirmed.json()) as { data: Record<string, string> };
    expect(document.data).toMatchObject({
      document_type: "birth_certificate",
      verification_status: "pending",
    });

    const tracked = await publicCall("application", { token });
    expect(tracked.status).toBe(200);
    expect(tracked.headers.get("cache-control")).toBe("no-store");
    const status = (await tracked.json()) as { data: { documents: unknown[] } };
    const pending = { document_type: "birth_certificate", verification_status: "pending" };
    expect(status.data.documents).toEqual([expect.objectContaining(pending)]);

    // The slot is this school's: under the other school's slug it is the token 404 again.
    const foreign = await publicCall(confirmPath, {
      slug: env.LIVE_OTHER_TENANT_SLUG,
      token,
      body: {},
    });
    const refused = await publicCall("application", { token: "x" });
    expect(foreign.status).toBe(404);
    expect(await foreign.text()).toBe(await refused.text());
  });
});
