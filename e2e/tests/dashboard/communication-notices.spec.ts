import { expect, test } from "@/fixtures";
import {
  COMMUNICATION_NOTICE_APPROVER_PERMISSIONS,
  COMMUNICATION_NOTICE_AUTHOR_PERMISSIONS,
  buildRole,
  buildUser,
  uuid,
} from "@/data/factories";
import {
  PublishingStore,
  buildStaffNotice,
  communicationPublishingModule,
  type MockApi,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * `/communication/notices` against a stubbed API: an author drafts a notice and submits it for
 * approval; an approver opens on the notices waiting for them, approves one and it gets its
 * number; a user who holds both keys (a custom role, D6) and submitted the notice sees Approve
 * disabled with the reason. The stub stamps `submitted_by` on `:submit` and refuses the
 * submitter as approver with the service's sentence (L5); the real gate, its CHECK constraint
 * and real role assignments are the live lane's (`communication-publishing.spec.ts`).
 */

const author = buildUser({
  id: uuid(),
  full_name: "Sana Iqbal",
  permissions: COMMUNICATION_NOTICE_AUTHOR_PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

const principal = buildUser({
  id: uuid(),
  full_name: "Ayesha Rahman",
  permissions: COMMUNICATION_NOTICE_APPROVER_PERMISSIONS,
  roles: [buildRole({ slug: "principal", name: "Principal", scope: "all" })],
});

const dual = buildUser({
  id: uuid(),
  full_name: "Bilal Ahmed",
  permissions: [...COMMUNICATION_NOTICE_AUTHOR_PERMISSIONS, "communication.notice.publish"],
  roles: [
    buildRole({ slug: "notice-author-approver", name: "Notice author and approver", scope: "all" }),
  ],
});

function stubNotices(mockApi: MockApi, store: PublishingStore) {
  mockApi.use(schoolOrganizationModule(), communicationPublishingModule(store));
}

test.describe("notices, as an author", () => {
  test.use({ authUser: author });

  test("drafts a notice and submits it for approval", async ({
    mockApi,
    noticesPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({ user: author });
    stubNotices(mockApi, store);
    await noticesPage.goto();

    await noticesPage.newNotice.click();
    await noticesPage.field("Title").fill("Winter uniform");
    await noticesPage.field("Text").fill("From Monday, the winter uniform is worn.");
    await noticesPage.audience("All guardians").check();
    await noticesPage.save.click();
    await expect(noticesPage.row("Winter uniform").getByText("Draft")).toBeVisible();

    await noticesPage.row("Winter uniform").click();
    await noticesPage.sheetAction("Submit for approval").click();
    await noticesPage.confirm("Submit").click();

    await expect(noticesPage.sheet.getByText("Waiting for approval")).toBeVisible();
    await expect(noticesPage.sheetAction("Edit")).toHaveCount(0);
    expect(store.notices[0]).toMatchObject({
      status: "pending_approval",
      submitted_by: author.id,
      audience_type: "guardians",
    });
  });
});

test.describe("notices, as an approver", () => {
  test.use({ authUser: principal });

  test("opens on the notices waiting for approval, approves one, and it gets its number", async ({
    mockApi,
    noticesPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({
      user: principal,
      notices: [
        buildStaffNotice({
          title: "Winter uniform",
          status: "pending_approval",
          submitted_by: author.id,
        }),
        buildStaffNotice({ title: "Old draft" }),
      ],
    });
    stubNotices(mockApi, store);
    await noticesPage.goto();

    await expect(noticesPage.statusFilter).toHaveText("Waiting for approval");
    await expect(noticesPage.row("Winter uniform")).toBeVisible();
    await expect(noticesPage.row("Old draft")).toHaveCount(0);

    await noticesPage.row("Winter uniform").click();
    await noticesPage.sheetAction("Approve and publish").click();
    await noticesPage.confirm("Approve and publish").click();

    await expect(noticesPage.sheet.getByText("NOT-2026-00001")).toBeVisible();
    // The sheet's "Published" date label shares the word, so the status is read off the row.
    await expect(noticesPage.row("Winter uniform").getByText("Published")).toBeVisible();
    expect(store.notices[0]).toMatchObject({ status: "published", approved_by: principal.id });
  });
});

test.describe("notices, as the submitter who also approves", () => {
  test.use({ authUser: dual });

  test("sees Approve disabled, with the reason", async ({
    mockApi,
    noticesPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({
      user: dual,
      notices: [
        buildStaffNotice({
          title: "Sports week",
          status: "pending_approval",
          submitted_by: dual.id,
        }),
      ],
    });
    stubNotices(mockApi, store);
    await noticesPage.goto();

    await noticesPage.row("Sports week").click();

    await expect(noticesPage.sheetAction("Approve and publish")).toBeDisabled();
    await expect(
      noticesPage.sheet.getByText("You submitted this notice; another approver must publish it."),
    ).toBeVisible();
    await expect(noticesPage.sheetAction("Return to draft")).toBeEnabled();
  });
});
