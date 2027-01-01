import { LOCALE_COOKIE_NAME } from "@/constants";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS } from "@/data/factories";
import { dialogOverflow, pageOverflow } from "@/lib/overflow";
import {
  buildGuardian,
  buildGuardianInvitation,
  guardianInvitationsModule,
  type GuardianInvitationsOptions,
  guardiansModule,
  jobsModule,
  PORTAL_INVITATIONS_JOB_ID,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * `/students/invitations` against a stubbed API: the parents are checked, chosen, confirmed and
 * sent in one job. Who may be invited, and that nobody is invited twice, is the API's own suite
 * and `tests/live/portal-invitations-journey.spec.ts`.
 */

const CHILD = {
  id: "student-0001",
  name: "Bilal Raza",
  class_name: "Grade 1",
  section_name: "Blue",
  has_portal_access: true,
};
const READY = [
  buildGuardianInvitation({ id: "guardian-1", children: [CHILD] }),
  buildGuardianInvitation({
    id: "guardian-2",
    first_name: "Omar",
    email: "omar.raza@example.test",
    children: [CHILD],
  }),
];
const NO_EMAIL = buildGuardianInvitation({
  id: "guardian-3",
  first_name: "Sana",
  email: null,
  children: [CHILD],
  state: "problem",
  problem: "no_email",
});
const RESULT = {
  total: 2,
  invited: 1,
  skipped: 1,
  failed: 0,
  not_attempted: 0,
  reasons: { changed: 1 },
  rows: [{ guardian_id: "guardian-2", code: "changed" }],
};

function invitationsApi(options: Partial<GuardianInvitationsOptions> = {}) {
  const guardians = [buildGuardian({ id: NO_EMAIL.id, first_name: "Sana" })];
  return [
    schoolOrganizationModule({ campuses: [], houses: [] }),
    guardiansModule({ guardians }),
    guardianInvitationsModule({ rows: [...READY, NO_EMAIL], guardians, ...options }),
    jobsModule({
      jobs: {
        [PORTAL_INVITATIONS_JOB_ID]: [
          { status: "running", progress: 50 },
          { status: "succeeded", progress: 100, result: RESULT },
        ],
      },
    }),
  ] as const;
}

test.describe("parent invitations", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "students.portal-account.invite",
        "students.guardian.view",
        "students.guardian.update",
      ],
    }),
  });

  test("checked parents are invited in one job, and the result says who was left out", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    guardianInvitationsPage: invitations,
  }) => {
    const sent: { body: unknown; key: string | undefined }[] = [];
    mockApi.use(
      ...invitationsApi({
        skipped: ["guardian-2"],
        onSend: (body, key) => sent.push({ body, key }),
      }),
    );
    await page.goto("/students");
    await page.getByRole("link", { name: "Parent invitations", exact: true }).click();
    await expect(invitations.tab("Ready to invite", 2)).toHaveAttribute("aria-selected", "true");
    await expect(invitations.row("Ayesha Raza")).toContainText("Bilal Raza Grade 1 Blue");

    await invitations.selectPage.click();
    await invitations.inviteButton(2).click();
    await expect(invitations.confirmation).toContainText(
      "Each parent will be able to see their children's records.",
    );
    await invitations.confirmation.getByRole("button", { name: "Send 2 invitations" }).click();

    await expect(page.getByText("1 parent invited")).toBeVisible();
    await expect(page.getByRole("list", { name: "Not invited" })).toHaveText(
      "1 whose details changed after you checked them. Check them again.",
    );
    await expect(invitations.tab("Invited", 1)).toBeVisible();
    await expect(invitations.tab("Ready to invite", 1)).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[0]?.body).toEqual({
      guardians: READY.map(({ id, version }) => ({ id, version })),
    });
  });

  test("a parent with no email is corrected here and can then be invited", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    guardianInvitationsPage: invitations,
  }) => {
    mockApi.use(...invitationsApi());
    await invitations.goto();
    await invitations.tab("Needs a fix", 1).click();
    await expect(invitations.row("Sana Raza")).toContainText("No email");
    await expect(invitations.checkboxes).toHaveCount(0);

    await invitations.setEmail("Sana Raza", "sana.raza@example.test");

    await expect(invitations.guardianForm).toBeHidden();
    await invitations.tab("Ready to invite", 3).click();
    await expect(invitations.row("Sana Raza")).toContainText("sana.raza@example.test");
    await page.getByRole("checkbox", { name: "Select Sana Raza" }).click();
    await page.getByRole("button", { name: "Invite 1 parent", exact: true }).click();
    await invitations.confirmation.getByRole("button", { name: "Send 1 invitation" }).click();
    await expect(invitations.tab("Invited", 1)).toBeVisible();
  });

  test("it fits a phone, in Urdu and right to left", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    guardianInvitationsPage: invitations,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);
    mockApi.use(...invitationsApi());
    await invitations.goto();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(invitations.row("Ayesha Raza")).toBeVisible();
    expect(await pageOverflow(page)).toBe(0);

    await invitations.checkboxes.first().click();
    // The one button in the bar that holds the count and opens the confirmation.
    await page.getByRole("button", { name: /^2 / }).click();
    const send = page.getByRole("alertdialog").getByRole("button", { name: /^2 / });
    await expect(send).toBeInViewport({ ratio: 1 });
    expect(await dialogOverflow(page.getByRole("alertdialog"))).toBeLessThanOrEqual(0);
    expect(await pageOverflow(page)).toBe(0);
  });
});
