import { API_PATH_PREFIX, env } from "@/env";
import { expect, test } from "@/fixtures";

/**
 * The dashboard's server relays `/api/auth/*` to the API it reads from its runtime env.
 *
 * `serve-app.sh` builds the dashboard with `API_BASE_URL=https://api.build.invalid/...` and
 * serves it with the stub's address, so these pass only if the relay target is read at
 * runtime. Server-side behaviour, so no `page.route`: Playwright's `request` fixture calls the
 * dashboard directly and the stub (scripts/tenant-lookup-stub.mjs) echoes what arrived.
 */
test.describe("auth proxy at runtime", () => {
  test.skip(env.LIVE_RUN, "the live lane has no echo stub; the real API answers there");

  test("relays to the runtime API with method, path, query and cookies, and returns Set-Cookie", async ({
    request,
  }) => {
    const response = await request.post(`${env.DASHBOARD_URL}/api/auth/e2e-echo?probe=1`, {
      headers: { cookie: "sh_refresh=abc" },
    });

    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      method: string;
      path: string;
      query: string;
      cookie: string | null;
    };
    expect(body.method).toBe("POST");
    expect(body.path).toBe(`${API_PATH_PREFIX}/auth/e2e-echo`);
    expect(body.query).toContain("probe=1");
    expect(body.cookie).toContain("sh_refresh=abc");
    expect(response.headers()["set-cookie"]).toContain("e2e_echo=1");
  });

  test("drops a forged client-IP header", async ({ request }) => {
    const response = await request.post(`${env.DASHBOARD_URL}/api/auth/e2e-echo`, {
      headers: { "x-schoolhub-client-ip": "6.6.6.6" },
    });

    expect(response.status()).toBe(200);
    const body = (await response.json()) as { clientIpHeader: string | null };
    // NUM_PROXIES is 0 here, so the dashboard adds none of its own either.
    expect(body.clientIpHeader).toBeNull();
  });

  test("passes an upstream redirect through instead of following it", async ({ request }) => {
    const response = await request.get(`${env.DASHBOARD_URL}/api/auth/e2e-redirect`, {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(302);
    expect(response.headers().location).toMatch(/\/auth\/e2e-echo$/);
  });
});
