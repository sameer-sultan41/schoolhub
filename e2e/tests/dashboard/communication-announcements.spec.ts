import { expect, test } from "@/fixtures";
import { COMMUNICATION_ANNOUNCER_PERMISSIONS, buildRole, buildUser, uuid } from "@/data/factories";
import {
  PUBLISHING_MESSAGES,
  PublishingStore,
  buildAnnouncement,
  buildSchoolClass,
  communicationPublishingModule,
  type MockApi,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * `/communication/announcements` against a stubbed API: an author drafts an announcement for
 * two classes' guardians, publishes it after a confirm that says who it reaches, and the row
 * turns Published and loses Edit, Delete and Publish; a publish whose audience reaches nobody
 * gets the server's 422 sentence and the dialog stays open. The stub
 * (`communicationPublishingModule`) applies the draft-only edit rule and the empty-audience
 * refusal with the services' own sentences (L5); who an audience really resolves to is the
 * Django suite's job.
 */

const author = buildUser({
  id: uuid(),
  full_name: "Sana Iqbal",
  permissions: COMMUNICATION_ANNOUNCER_PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

const classSix = buildSchoolClass({ name: "Class 6", level: 6 });
const classSeven = buildSchoolClass({ name: "Class 7", level: 7 });
const classNine = buildSchoolClass({ name: "Class 9", level: 9 });

function stubAnnouncements(mockApi: MockApi, store: PublishingStore) {
  mockApi.use(
    schoolOrganizationModule({ classes: [classSix, classSeven, classNine] }),
    communicationPublishingModule(store),
  );
}

test.describe("announcements, as an author who publishes", () => {
  test.use({ authUser: author });

  test("drafts for two classes' guardians, publishes, and the row is read-only", async ({
    mockApi,
    announcementsPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({
      user: author,
      populatedClassIds: [classSix.id, classSeven.id],
    });
    stubAnnouncements(mockApi, store);
    await announcementsPage.goto();

    await announcementsPage.newAnnouncement.click();
    await announcementsPage.field("Title").fill("Sports day");
    await announcementsPage.field("Text").fill("Friday, on the main field.");
    await announcementsPage.audience("Guardians of the selected classes").check();
    await announcementsPage.checkbox("Class 6").check();
    await announcementsPage.checkbox("Class 7").check();
    await announcementsPage.save.click();

    const row = announcementsPage.row("Sports day");
    await expect(row.getByText("Draft")).toBeVisible();
    await expect(row.getByText("Guardians of Class 6, Class 7")).toBeVisible();
    expect(store.announcements[0]).toMatchObject({
      audience_type: "class",
      audience_filter: { class_ids: [classSix.id, classSeven.id] },
    });

    await announcementsPage.rowAction("Sports day", "Publish").click();
    await expect(
      announcementsPage.confirmDialog.getByText("To: Guardians of Class 6, Class 7 · All campuses"),
    ).toBeVisible();
    await announcementsPage.confirm("Publish").click();

    await expect(row.getByText("Published")).toBeVisible();
    await expect(announcementsPage.rowAction("Sports day", "Edit")).toHaveCount(0);
    await expect(announcementsPage.rowAction("Sports day", "Delete")).toHaveCount(0);
    await expect(announcementsPage.rowAction("Sports day", "Publish")).toHaveCount(0);
  });

  test("a publish that reaches nobody shows the server's sentence and stays open", async ({
    mockApi,
    announcementsPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({
      user: author,
      populatedClassIds: [classSix.id],
      announcements: [
        buildAnnouncement({
          title: "Science fair",
          audience_type: "class",
          audience_filter: { class_ids: [classNine.id] },
        }),
      ],
    });
    stubAnnouncements(mockApi, store);
    await announcementsPage.goto();

    await announcementsPage.rowAction("Science fair", "Publish").click();
    await announcementsPage.confirm("Publish").click();

    await expect(
      announcementsPage.confirmDialog.getByText(PUBLISHING_MESSAGES.emptyAudience),
    ).toBeVisible();
    await expect(announcementsPage.confirmDialog).toBeVisible();
    expect(store.announcements[0]?.status).toBe("draft");
  });
});
