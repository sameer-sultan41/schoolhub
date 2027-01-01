import { randomUUID } from "node:crypto";

import type { ApiSchemas } from "@schoolhub/api-client";

import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { todaysSession } from "@/lib/live-attendance-register";
import { SETUP_MARGIN_MS } from "@/lib/live-fees-scope";
import { awaitJobResult, LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { buildParentsFile, importStudents, seedImportPlacement } from "@/lib/live-student-import";

/**
 * Live lane — requires the real stack, seeded (see `tests/live/tenant-isolation.spec.ts`'s header).
 *
 * ADR-0073: a school imports its students, checks their parents, corrects two who were typed with
 * one address, and invites them all in one job. The same list sent again invites nobody.
 *
 * Auth budget (e2e/AGENTS.md): **one** browser login and **no** refresh; the API side uses the
 * worker's cached session. Waits: three background jobs (the import and the two sends).
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("a school invites the parents it has checked, once", async ({
  page,
  loginPage,
  dashboardPage,
  guardianInvitationsPage: invitations,
  liveApiClient,
}) => {
  test.setTimeout(3 * LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
  const session = await todaysSession(liveApiClient);
  const placement = await seedImportPlacement(liveApiClient);
  const parents = buildParentsFile(placement);
  const importJob = await importStudents(liveApiClient, parents.file, session.id);
  expect(await awaitJobResult(liveApiClient, importJob)).toMatchObject({ succeeded: 3 });

  await test.step("one parent is ready and two share an address", async () => {
    await loginPage.goto();
    await loginPage.signIn({
      identifier: env.LIVE_ADMIN_IDENTIFIER,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL("/dashboard");
    // The permission-gated nav renders only after the dashboard's own data loads.
    await expect(dashboardPage.heading).toBeVisible();
    await dashboardPage.navLink("Students").click();
    await page.getByRole("link", { name: "Parent invitations", exact: true }).click();
    await invitations.classFilter.click();
    await page.getByRole("option", { name: placement.className, exact: true }).click();
    await expect(invitations.tab("Ready to invite", 1)).toBeVisible();
    await invitations.tab("Needs a fix", 2).click();
    for (const name of parents.sharing) {
      await expect(invitations.row(name)).toContainText("Email shared");
    }
  });

  await test.step("a corrected address makes both ready", async () => {
    await invitations.setEmail(parents.sharing[1], parents.ownEmail);
    await expect(invitations.guardianForm).toBeHidden();
    await invitations.tab("Ready to invite", 3).click();
    await expect(invitations.row(parents.sharing[1])).toContainText(parents.ownEmail);
  });

  await test.step("all three are invited", async () => {
    await invitations.selectPage.click();
    await invitations.inviteButton(3).click();
    await invitations.confirmation.getByRole("button", { name: "Send 3 invitations" }).click();
    await expect(page.getByText("3 parents invited")).toBeVisible({ timeout: LIVE_JOB_TIMEOUT_MS });
    await expect(invitations.tab("Invited", 3)).toBeVisible();
  });

  await test.step("the same parents sent again are not invited twice", async () => {
    const { data: rows } = await liveApiClient.get<ApiSchemas["GuardianInvitation"][]>(
      "/guardian-invitations",
      { query: { class_id: placement.classId } },
    );
    expect(rows.map((row) => row.state)).toEqual(["invited", "invited", "invited"]);
    // The screen offers no tick for them, so send them as another client could.
    const again = await liveApiClient.post<{ job_id: string }>(
      "/guardian-invitations:bulk-send",
      { guardians: rows.map(({ id, version }) => ({ id, version })) },
      { idempotencyKey: randomUUID() },
    );
    expect(await awaitJobResult(liveApiClient, again.data.job_id)).toMatchObject({
      invited: 0,
      reasons: { already_invited: 3 },
    });
  });
});
