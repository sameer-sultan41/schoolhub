/** @jest-environment node */
import { ApiError } from "@schoolhub/api-client";
import {
  admissionsApi,
  APPLICATION_TOKEN_HEADER,
  CAPTCHA_HEADER,
  type GuardedWrite,
} from "../public-api";

const mockFetch = jest.fn();

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

const API_ORIGIN = "https://api.schoolhub.test";
const WRITE: GuardedWrite = { captchaToken: "captcha-1", idempotencyKey: "key-1" };
const ENQUIRY = { enquirer_name: "Ayesha", phone: "0300" };

function reply(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function lastCall(): { url: string; init: RequestInit; headers: Headers } {
  const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
  return { url, init, headers: new Headers(init.headers) };
}

describe("admissionsApi", () => {
  it("names the school on every call and sends no credentials", async () => {
    mockFetch.mockResolvedValue(reply([]));

    await admissionsApi(API_ORIGIN, "cityschool").listCampaigns();

    const { url, init, headers } = lastCall();
    expect(url).toBe(`${API_ORIGIN}/api/v1/public/admissions/campaigns`);
    expect(headers.get("X-Tenant-Slug")).toBe("cityschool");
    expect(headers.has("Authorization")).toBe(false);
    expect(init.credentials).toBeUndefined();
  });

  it("sends the CAPTCHA token and the idempotency key as headers, never in the body", async () => {
    mockFetch.mockResolvedValue(reply({ application_no: "A-1", status: "draft", token: "t" }));
    const body = {
      campaign_id: "c1",
      applicant_name: "Zain",
      applicant_dob: "2018-01-01",
      guardian_name: "Ali",
      guardian_phone: "0300",
      class_id: "k1",
      submit: false,
    };

    await admissionsApi(API_ORIGIN, "cityschool").createApplication(body, WRITE);

    const { url, init, headers } = lastCall();
    expect(url).toBe(`${API_ORIGIN}/api/v1/public/admissions/applications`);
    expect(headers.get(CAPTCHA_HEADER)).toBe("captcha-1");
    expect(headers.get("Idempotency-Key")).toBe("key-1");
    expect(init.body).toBe(JSON.stringify(body));
    expect(init.body).not.toContain("captcha-1");
  });

  it("sends the session token only in its header", async () => {
    mockFetch.mockResolvedValue(reply({ status: "draft" }));

    await admissionsApi(API_ORIGIN, "cityschool").getApplication("session-token");

    const { url, headers } = lastCall();
    expect(url).toBe(`${API_ORIGIN}/api/v1/public/admissions/application`);
    expect(url).not.toContain("session-token");
    expect(headers.get(APPLICATION_TOKEN_HEADER)).toBe("session-token");
  });

  it("submits with the session token, the CAPTCHA token and the idempotency key", async () => {
    mockFetch.mockResolvedValue(reply({ status: "submitted" }));

    await admissionsApi(API_ORIGIN, "cityschool").submitApplication("session-token", WRITE);

    const { url, headers } = lastCall();
    expect(url).toBe(`${API_ORIGIN}/api/v1/public/admissions/application:submit`);
    expect(headers.get(APPLICATION_TOKEN_HEADER)).toBe("session-token");
    expect(headers.get(CAPTCHA_HEADER)).toBe("captcha-1");
    expect(headers.get("Idempotency-Key")).toBe("key-1");
  });

  it("patches the draft with the session token", async () => {
    mockFetch.mockResolvedValue(reply({ status: "draft" }));

    await admissionsApi(API_ORIGIN, "cityschool").patchApplication("session-token", {
      applicant_name: "Zain",
    });

    const { init, headers } = lastCall();
    expect(init.method).toBe("PATCH");
    expect(headers.get(APPLICATION_TOKEN_HEADER)).toBe("session-token");
  });

  it("posts an enquiry behind the CAPTCHA token", async () => {
    mockFetch.mockResolvedValue(reply({ status: "received" }));

    await admissionsApi(API_ORIGIN, "cityschool").createEnquiry(ENQUIRY, WRITE);

    const { url, headers } = lastCall();
    expect(url).toBe(`${API_ORIGIN}/api/v1/public/admissions/enquiries`);
    expect(headers.get(CAPTCHA_HEADER)).toBe("captcha-1");
  });

  it("escapes the upload id in the confirm path", async () => {
    mockFetch.mockResolvedValue(reply({ id: "u" }));

    await admissionsApi(API_ORIGIN, "cityschool").confirmDocument("session-token", "a/b");

    expect(lastCall().url).toBe(
      `${API_ORIGIN}/api/v1/public/admissions/application/documents/a%2Fb:confirm`,
    );
  });

  it("turns a WAF's HTML 403 into an ApiError instead of crashing", async () => {
    mockFetch.mockResolvedValue(
      new Response("<html>403 ERROR</html>", {
        status: 403,
        statusText: "Forbidden",
        headers: { "Content-Type": "text/html" },
      }),
    );

    const call = admissionsApi(API_ORIGIN, "cityschool").createEnquiry(ENQUIRY, WRITE);

    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toMatchObject({ status: 403 });
  });
});
