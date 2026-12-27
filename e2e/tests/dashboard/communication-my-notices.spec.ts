import { expect, test } from "@/fixtures";
import { COMMUNICATION_ACCOUNTANT_PERMISSIONS, buildRole, buildUser, uuid } from "@/data/factories";
import { PublishingStore, buildNotice, communicationPublishingModule } from "@/mocks";

/**
 * `/communication/my-notices` against a stubbed API: an accountant, who cannot open the
 * authors' Notices list (the stub answers it 403), reads a notice they were sent and
 * acknowledges it. Which notices reach whom is the backend tests' (`my_notices/tests/`).
 */

const accountant = buildUser({
  id: uuid(),
  full_name: "Hina Malik",
  permissions: COMMUNICATION_ACCOUNTANT_PERMISSIONS,
  roles: [buildRole({ slug: "accountant", name: "Accountant", scope: "all" })],
});

test.describe("my notices, as an accountant", () => {
  test.use({ authUser: accountant });

  test("opens a received notice and acknowledges it", async ({
    mockApi,
    myNoticesPage,
    signedIn: _signedIn,
  }) => {
    const store = new PublishingStore({
      user: accountant,
      received: [
        buildNotice({
          title: "Fire drill",
          requires_acknowledgment: true,
          acknowledged_at: null,
        }),
      ],
    });
    mockApi.use(communicationPublishingModule(store));
    await myNoticesPage.goto();

    await expect(myNoticesPage.section("My notices")).toBeVisible();
    await expect(myNoticesPage.section("Notices")).toHaveCount(0);
    await expect(myNoticesPage.needsAcknowledgment).toBeVisible();

    await myNoticesPage.notice("Fire drill").click();
    await myNoticesPage.acknowledge.click();
    await expect(myNoticesPage.acknowledged).toBeVisible();
    await expect(myNoticesPage.acknowledge).toHaveCount(0);

    await myNoticesPage.backToNotices.click();
    await expect(myNoticesPage.notice("Fire drill")).toBeVisible();
    await expect(myNoticesPage.needsAcknowledgment).toHaveCount(0);
  });
});
