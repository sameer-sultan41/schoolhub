import { type ApiSchemas, createApiClient, type operations } from "@schoolhub/api-client";

/**
 * Browser-side calls to the public API — the one write path the renderer has.
 *
 * Deliberately separate from `./api.ts`, which is server-only and read-only by design (it
 * carries the renderer's machine token and must never gain a POST). Public forms post **from
 * the browser** straight to the public endpoint, so the machine token is never involved
 * (website-builder.md §6); the API re-validates the tenant, rate-limits and de-duplicates.
 */
export const CONTACT_SUBMISSIONS_PATH = "/api/v1/public/contact-submissions";

/** The honeypot field: a bot fills it, the API then answers 201 and stores nothing. */
export const HONEYPOT_FIELD = "company_website";

/** The subject that tags a contact message as an admission enquiry (admissions module off). */
export const ADMISSION_ENQUIRY_SUBJECT = "Admission enquiry";

export type PublicContactSubmission = ApiSchemas["PublicContactSubmission"];

/**
 * Posts the contact form. Resolves to whether the API accepted it; rejects on network failure.
 *
 * `apiOrigin` is the server's runtime `API_PUBLIC_ORIGIN`, handed down as a prop: empty means
 * same-origin. Never a `NEXT_PUBLIC` value, which would be fixed when the image is built.
 *
 * `idempotencyKey` is random and belongs to one fill of the form, so a retry after a lost
 * response replays the first answer instead of storing the message twice. A guessable key would
 * let a later visitor replay another's reply.
 */
export async function submitPublicForm(
  apiOrigin: string,
  tenantSlug: string,
  submission: PublicContactSubmission,
  idempotencyKey: string,
): Promise<boolean> {
  const response = await fetch(`${apiOrigin}${CONTACT_SUBMISSIONS_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Re-validated server-side against the request's Origin; never trusted as-is.
      "X-Tenant-Slug": tenantSlug,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(submission),
  });
  return response.ok;
}

// ---- admissions (D2b, D5, D6) ----------------------------------------------------------------

type SubmitHeaders = operations["public_admissions_application_submit"]["parameters"]["header"];

/** The public admissions routes, under the API root. */
export const PUBLIC_ADMISSIONS_PATH = "/public/admissions";
/** The Turnstile token: a header, never the body, so it stays out of the idempotency fingerprint. */
export const CAPTCHA_HEADER = "CF-Turnstile-Response" satisfies keyof SubmitHeaders;
/** The applicant's session token (D5): only ever this header, never a path, query or cookie. */
export const APPLICATION_TOKEN_HEADER = "X-Application-Token" satisfies keyof SubmitHeaders;
export const TENANT_SLUG_HEADER = "X-Tenant-Slug" satisfies keyof SubmitHeaders;

export type PublicAdmissionCampaign = ApiSchemas["PublicAdmissionCampaign"];
export type PublicEnquiry = ApiSchemas["PublicEnquiry"];
export type PublicApplicationCreate = ApiSchemas["PublicApplicationCreate"];
export type PublicApplicationWrite = ApiSchemas["PatchedPublicApplicationWrite"];
export type PublicApplicationIssued = ApiSchemas["PublicApplicationIssued"];
export type PublicApplicationStatus = ApiSchemas["PublicApplicationStatus"];
export type PublicDocumentUploadRequest = ApiSchemas["PublicDocumentUploadRequest"];
export type PublicDocumentUpload = ApiSchemas["PublicDocumentUpload"];
export type PublicDocumentConfirmed = ApiSchemas["PublicDocumentConfirmed"];
export type PublicRequestLink = ApiSchemas["PublicRequestLink"];
export type PublicExchangeLink = ApiSchemas["PublicExchangeLink"];
export type PublicSessionToken = ApiSchemas["PublicSessionToken"];
export type PublicWithdraw = ApiSchemas["PublicWithdraw"];
export type PublicReceived = ApiSchemas["PublicReceived"];

/** A CAPTCHA-guarded write: the widget's token and the key of one logical submit. */
export interface GuardedWrite {
  captchaToken: string;
  idempotencyKey: string;
}

/**
 * The public admissions API for one school, called from the browser.
 *
 * Built on the shared transport (`@schoolhub/api-client`): it unwraps the `data` envelope and
 * turns every failure, a CloudFront WAF's HTML 403 included, into an `ApiError`. No credentials
 * and no cookies: the applicant is identified only by the session-token header.
 */
export function admissionsApi(apiOrigin: string, tenantSlug: string) {
  const client = createApiClient({
    baseUrl: `${apiOrigin}/api/v1`,
    defaultHeaders: { [TENANT_SLUG_HEADER]: tenantSlug },
  });
  const path = (suffix: string) => `${PUBLIC_ADMISSIONS_PATH}/${suffix}`;
  const withToken = (token: string) => ({ [APPLICATION_TOKEN_HEADER]: token });
  const guarded = (write: GuardedWrite, token?: string) => ({
    idempotencyKey: write.idempotencyKey,
    headers: { [CAPTCHA_HEADER]: write.captchaToken, ...(token ? withToken(token) : {}) },
  });

  return {
    async listCampaigns(): Promise<PublicAdmissionCampaign[]> {
      return (await client.get<PublicAdmissionCampaign[]>(path("campaigns"))).data;
    },
    async createEnquiry(body: PublicEnquiry, write: GuardedWrite): Promise<PublicReceived> {
      return (await client.post<PublicReceived>(path("enquiries"), body, guarded(write))).data;
    },
    async createApplication(
      body: PublicApplicationCreate,
      write: GuardedWrite,
    ): Promise<PublicApplicationIssued> {
      return (
        await client.post<PublicApplicationIssued>(path("applications"), body, guarded(write))
      ).data;
    },
    async getApplication(token: string): Promise<PublicApplicationStatus> {
      return (
        await client.get<PublicApplicationStatus>(path("application"), {
          headers: withToken(token),
        })
      ).data;
    },
    async patchApplication(
      token: string,
      body: PublicApplicationWrite,
    ): Promise<PublicApplicationStatus> {
      return (
        await client.patch<PublicApplicationStatus>(path("application"), body, {
          headers: withToken(token),
        })
      ).data;
    },
    async submitApplication(token: string, write: GuardedWrite): Promise<PublicApplicationStatus> {
      return (
        await client.post<PublicApplicationStatus>(
          path("application:submit"),
          undefined,
          guarded(write, token),
        )
      ).data;
    },
    async presignDocument(
      token: string,
      body: PublicDocumentUploadRequest,
    ): Promise<PublicDocumentUpload> {
      return (
        await client.post<PublicDocumentUpload>(path("application/documents"), body, {
          headers: withToken(token),
        })
      ).data;
    },
    async confirmDocument(token: string, uploadId: string): Promise<PublicDocumentConfirmed> {
      return (
        await client.post<PublicDocumentConfirmed>(
          path(`application/documents/${encodeURIComponent(uploadId)}:confirm`),
          undefined,
          { headers: withToken(token) },
        )
      ).data;
    },
    async confirmOffer(token: string, idempotencyKey: string): Promise<PublicApplicationStatus> {
      return (
        await client.post<PublicApplicationStatus>(path("application:confirm-offer"), undefined, {
          idempotencyKey,
          headers: withToken(token),
        })
      ).data;
    },
    async withdraw(
      token: string,
      body: PublicWithdraw,
      idempotencyKey: string,
    ): Promise<PublicApplicationStatus> {
      return (
        await client.post<PublicApplicationStatus>(path("application:withdraw"), body, {
          idempotencyKey,
          headers: withToken(token),
        })
      ).data;
    },
    async requestLink(body: PublicRequestLink, captchaToken: string): Promise<PublicReceived> {
      return (
        await client.post<PublicReceived>(path("application:request-link"), body, {
          headers: { [CAPTCHA_HEADER]: captchaToken },
        })
      ).data;
    },
    async exchangeLink(body: PublicExchangeLink): Promise<PublicSessionToken> {
      return (await client.post<PublicSessionToken>(path("application:exchange-link"), body)).data;
    },
  };
}

export type AdmissionsApi = ReturnType<typeof admissionsApi>;
