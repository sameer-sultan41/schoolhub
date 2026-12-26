import type { ApiSchemas } from "@schoolhub/api-client";
import type { LoginResponse } from "@schoolhub/types";
import { TENANT_HOST_HEADER, TENANT_SLUG_HEADER } from "@/constants";
import { buildLiveCampus } from "@/data/live-factories";
import { env, tenantOrigin } from "@/env";
import { expect, test } from "@/fixtures";
import { createTitleWithCopy, fineOnLoan, issueCopy, returnLoan } from "@/lib/live-library";
import { createStudentReadyToEnrol } from "@/lib/live-student";
import { E2E_REPORT_DELIVERY_ID } from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack (Postgres + PgBouncer + Django + both apps):
 *
 *   ./infra/scripts/seed-dev.sh   # brings up the stack AND seeds the two tenants + admin
 *   E2E_NO_SERVER=1 E2E_API_BASE_URL=http://localhost:8000/api/v1 pnpm e2e:live
 *
 * (see e2e/README.md's "Running the live lane" for the full explanation)
 *
 * These are the assertions a stubbed API cannot make honestly: a stub returns whatever it
 * was told to, so proving Row-Level Security binds needs real rows in a real database.
 */
// Guest context: the `live` project now applies the shared `live-setup` session by
// default (see playwright.config.ts and tests/live/live.setup.ts) — without opting out
// here, the first test's `loginPage.goto()` would already be authenticated and the
// proxy would redirect straight past /login before signIn() ever ran.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("tenant isolation", () => {
  test("signs in against the real API and survives a cold reload", async ({ page, loginPage }) => {
    await loginPage.goto();
    await loginPage.signIn({
      identifier: env.LIVE_ADMIN_IDENTIFIER,
      password: env.LIVE_ADMIN_PASSWORD,
    });

    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // The access token is memory-only, so a reload exercises the real refresh-cookie
    // rotation rather than a token still sitting in memory.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  test("an authenticated cross-tenant read is 404, never 403", async ({ request }) => {
    // Authenticate this API context explicitly. `request` is an isolated
    // APIRequestContext: it shares neither the browser's cookies nor the access token the
    // app keeps in memory, so a browser sign-in would leave these calls anonymous and the
    // API would answer 401 — passing the test for entirely the wrong reason.
    const login = await request.post(`${env.API_BASE_URL}/auth/login`, {
      data: {
        identifier: env.LIVE_ADMIN_IDENTIFIER,
        password: env.LIVE_ADMIN_PASSWORD,
      },
    });
    expect(login.status()).toBe(200);
    const { data } = (await login.json()) as { data: LoginResponse };
    const auth = { Authorization: `Bearer ${data.access_token}` };

    // A 403 would confirm the row exists in some other tenant; the API returns 404 so a
    // probe cannot distinguish "not yours" from "not there" (api-architecture.md §2.3).
    const response = await request.get(
      `${env.API_BASE_URL}/campuses/00000000-0000-0000-0000-000000000000`,
      { headers: auth },
    );

    expect(response.status()).toBe(404);
    const body = (await response.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("not_found");
  });

  test("another school's library title, copy, member, loan and fine are 404", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    const campus = (await liveApiClient.post<ApiSchemas["Campus"]>("/campuses", buildLiveCampus()))
      .data;
    const student = await createStudentReadyToEnrol(liveApiClient, campus.id);
    const member = (
      await liveApiClient.post<ApiSchemas["LibraryMember"]>("/library-members", {
        member_type: "student",
        student_id: student.id,
      })
    ).data;
    const { title, copy } = await createTitleWithCopy(liveApiClient);
    const loan = await issueCopy(liveApiClient, copy.id, member.id);
    // A damaged return drafts a fine whatever the school's overdue rate is.
    await returnLoan(liveApiClient, loan.id, "damaged");
    const fine = await fineOnLoan(liveApiClient, loan.id, "damage");

    for (const path of [
      `/book-titles/${title.id}`,
      `/book-copies/${copy.id}`,
      `/library-members/${member.id}`,
      `/book-issues/${loan.id}`,
      `/library-fines/${fine.id}`,
    ]) {
      // The row is really there for its own school, so the other school's 404 is about the tenant.
      const own = await liveApiClient.get<{ id: string }>(path);
      expect(own.data.id, path).toBe(path.split("/").at(-1));
      await expect(liveOtherTenantApiClient.get(path), path).rejects.toMatchObject({
        status: 404,
        code: "not_found",
      });
    }

    const loans = await liveOtherTenantApiClient.get<ApiSchemas["BookIssue"][]>("/book-issues", {
      query: { student_id: student.id },
    });
    expect(loans.data).toEqual([]);
  });

  test("another school's campus runs no report, and its saved reports and deliveries are 404", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    const campus = (await liveApiClient.post<{ id: string }>("/campuses", buildLiveCampus())).data;
    const run = "/reports/fees.collection-by-method:run";
    const config = { filters: { campus: campus.id }, period: { name: "last_month" } };
    // The school's own run is the control: the other's refusal below is about whose campus it is.
    expect((await liveApiClient.post<ApiSchemas["ReportRun"]>(run, config)).data.rows).toEqual([]);
    await expect(liveOtherTenantApiClient.post(run, config)).rejects.toMatchObject({
      status: 422,
      details: [{ field: "filters.campus", issue: "This choice is not available." }],
    });

    const saved = (
      await liveApiClient.post<ApiSchemas["SavedReport"]>("/saved-reports", {
        name: `E2E Isolation ${campus.id}`,
        report_key: "fees.collection-by-method",
        config,
        // Shared with the whole school, so only the tenant can hide it.
        visibility: "tenant",
      })
    ).data;
    const me = (await liveApiClient.get<ApiSchemas["Me"]>("/auth/me")).data;
    const schedule = (
      await liveApiClient.post<ApiSchemas["ReportSchedule"]>("/report-schedules", {
        saved_report_id: saved.id,
        frequency: "daily",
        run_at: { time: "07:30" },
        format: "pdf",
        recipients: { user_ids: [me.id], role_ids: [] },
      })
    ).data;

    for (const path of [
      `/saved-reports/${saved.id}`,
      `/report-schedules/${schedule.id}`,
      `/report-deliveries/${E2E_REPORT_DELIVERY_ID}`,
    ]) {
      const own = await liveApiClient.get<{ id: string }>(path);
      expect(own.data.id, path).toBe(path.split("/").at(-1));
      await expect(liveOtherTenantApiClient.get(path), path).rejects.toMatchObject({
        status: 404,
        code: "not_found",
      });
    }
    const listed = await liveOtherTenantApiClient.get<ApiSchemas["SavedReport"][]>(
      "/saved-reports",
      { query: { search: saved.name } },
    );
    expect(listed.data).toEqual([]);

    // An active schedule would send on a stack that stays up.
    await liveApiClient.delete(`/report-schedules/${schedule.id}`);
  });

  test("a client-supplied tenant header cannot select a school", async ({ page }) => {
    // Only reachable with a host that resolves to a real tenant — the proxy deletes
    // inbound x-schoolhub-* headers before setting its own, and without that anyone could
    // read any school's site by sending one header.
    await page.setExtraHTTPHeaders({
      [TENANT_SLUG_HEADER]: env.LIVE_OTHER_TENANT_SLUG,
      [TENANT_HOST_HEADER]: new URL(tenantOrigin(env.LIVE_OTHER_TENANT_SLUG)).host,
    });

    await page.goto(tenantOrigin(env.LIVE_TENANT_SLUG));

    // The spoofed headers must be ignored: the page belongs to the host, not the header.
    await expect(page.locator("body")).not.toContainText(env.LIVE_OTHER_TENANT_SLUG);
  });
});
