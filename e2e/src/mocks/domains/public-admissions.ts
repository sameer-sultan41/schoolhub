import type { Page, Route } from "@playwright/test";
import { API_ROUTE_GLOB } from "@/env";

/**
 * The public admissions API as the browser sees it (the apply form and the tracking page call it
 * directly). Not a `MockModule`: it needs the application token header and its own CORS list,
 * which the dashboard router does not allow.
 */

export const ADMISSIONS_TOKEN = "e2e-session-token";
export const ADMISSIONS_CLASS_ID = "22222222-2222-4222-8222-222222222222";

const CAMPAIGN = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "2027 intake",
  description: "",
  start_date: "2026-12-01",
  end_date: "2027-03-01",
  application_fee: "0",
  required_documents: ["birth_certificate"],
  classes: [{ id: ADMISSIONS_CLASS_ID, name: "Class 1" }],
  form_schema: { fields: [] },
};

const STATUS = {
  application_no: "APP-2027-0001",
  status: "submitted",
  submitted_at: "2026-12-21T10:00:00Z",
  campaign: { id: CAMPAIGN.id, name: CAMPAIGN.name },
  applicant_name: "Zain Ali",
  applicant_dob: "2018-04-02",
  applicant_gender: "",
  guardian_name: "Ali Raza",
  guardian_phone: "03001234567",
  guardian_email: "",
  form_data: {},
  required_documents: ["birth_certificate"],
  documents: [],
  can_upload: true,
  next_interview: null,
  decision: null,
  class: { id: ADMISSIONS_CLASS_ID, name: "Class 1" },
};

/** The API answers a browser from another origin only with these headers allowed. */
function cors(route: Route): Record<string, string> {
  return {
    "access-control-allow-origin": route.request().headers().origin ?? "*",
    "access-control-allow-headers":
      "content-type,idempotency-key,x-tenant-slug,x-application-token,cf-turnstile-response",
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
  };
}

export async function stubPublicAdmissions(page: Page): Promise<{ sentTokens: string[] }> {
  const sentTokens: string[] = [];
  await page.route(API_ROUTE_GLOB, async (route) => {
    const request = route.request();
    const headers = cors(route);
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const path = new URL(request.url()).pathname;
    const token = request.headers()["x-application-token"];
    if (token) sentTokens.push(token);
    const reply = (status: number, data: unknown) =>
      route.fulfill({
        status,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ data }),
      });

    if (path.endsWith("/public/admissions/campaigns")) return reply(200, [CAMPAIGN]);
    if (path.endsWith("/public/admissions/applications")) {
      return reply(201, {
        application_no: STATUS.application_no,
        status: "submitted",
        token: ADMISSIONS_TOKEN,
      });
    }
    if (path.endsWith("/public/admissions/application")) {
      return reply(
        token === ADMISSIONS_TOKEN ? 200 : 404,
        token === ADMISSIONS_TOKEN ? STATUS : null,
      );
    }
    return reply(404, null);
  });
  return { sentTokens };
}
