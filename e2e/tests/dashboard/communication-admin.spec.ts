import { expect, test } from "@/fixtures";
import { COMMUNICATION_ADMIN_PERMISSIONS, buildRole, buildUser, uuid } from "@/data/factories";
import {
  CommunicationAdminStore,
  buildDeliveryLog,
  buildPreferenceMatrix,
  communicationAdminModule,
  notificationPreferencesModule,
} from "@/mocks";

/**
 * The Communication administration tabs against a stubbed API, as a school admin: override the
 * notice-published email with a variable chip, preview it (each variable shows as `[name]`) and
 * reset it to the default; turn SMS off for Fees in My notifications while the emergency row
 * stays locked; and open a failed delivery from the filtered log to read its message. The stubs
 * (`communicationAdminModule`, `notificationPreferencesModule`) apply `assert_override_is_valid`
 * and the emergency floor in the server's words, and the delivery list leaves out the message
 * text as the real list does (L5).
 */

const admin = buildUser({
  id: uuid(),
  full_name: "Sana Iqbal",
  permissions: COMMUNICATION_ADMIN_PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

const NOTICE_PUBLISHED = "A formal notice has been published.";

test.describe("communication administration, as a school admin", () => {
  test.use({ authUser: admin });

  test("overrides a template with a variable, previews it and resets it", async ({
    mockApi,
    templatesPage,
    signedIn: _signedIn,
  }) => {
    const store = new CommunicationAdminStore({ user: admin });
    mockApi.use(communicationAdminModule(store));
    await templatesPage.goto();

    await expect(templatesPage.row(NOTICE_PUBLISHED, "Email").getByText("Default")).toBeVisible();
    await templatesPage.rowAction(NOTICE_PUBLISHED, "Email", "Override").click();
    await templatesPage.field("Message").fill("Please read: ");
    await templatesPage.insertVariable("notice.title").click();
    await templatesPage.save.click();

    await expect(
      templatesPage.row(NOTICE_PUBLISHED, "Email").getByText("Overridden"),
    ).toBeVisible();
    expect(store.overrides).toHaveLength(1);
    expect(store.overrides[0]).toMatchObject({
      code: "communication.notice-published",
      channel: "email",
      locale: "en",
      body: "Please read: {{ notice.title }}",
    });

    await templatesPage.rowAction(NOTICE_PUBLISHED, "Email", "Preview").click();
    await expect(templatesPage.dialog.getByText("Please read: [notice.title]")).toBeVisible();
    await templatesPage.dialog.getByRole("button", { name: "Close" }).click();

    await templatesPage.rowAction(NOTICE_PUBLISHED, "Email", "Reset to default").click();
    await templatesPage.confirmDialog.getByRole("button", { name: "Reset", exact: true }).click();

    await expect(templatesPage.row(NOTICE_PUBLISHED, "Email").getByText("Default")).toBeVisible();
    expect(store.overrides).toHaveLength(0);
  });

  test("turns SMS off for Fees, and the emergency row stays locked", async ({
    mockApi,
    myNotificationsPage,
    signedIn: _signedIn,
  }) => {
    const preferences = buildPreferenceMatrix();
    mockApi.use(notificationPreferencesModule(preferences));
    await myNotificationsPage.goto();

    await expect(myNotificationsPage.section("My notifications")).toBeVisible();
    const feesBySms = myNotificationsPage.preference("Fees", "SMS");
    await expect(feesBySms).toBeChecked();
    await feesBySms.click();

    await expect(feesBySms).not.toBeChecked();
    expect(
      preferences.find((row) => row.event_category === "fees" && row.channel === "sms")?.is_enabled,
    ).toBe(false);
    await expect(myNotificationsPage.preference("Emergency", "SMS")).toBeDisabled();
    await expect(myNotificationsPage.preference("Emergency", "Email")).toBeChecked();
  });

  test("opens a failed delivery from the filtered log and reads its message", async ({
    mockApi,
    deliveryLogsPage,
    page,
    signedIn: _signedIn,
  }) => {
    const failed = buildDeliveryLog({
      channel: "email",
      status: "failed",
      recipient_address: "f*****@example.test",
      body: "Fees for December are due on the 10th.",
      error_message: "Mailbox full.",
      delivered_at: null,
      created_at: "2026-11-30T10:00:00Z",
    });
    const delivered = buildDeliveryLog({ recipient_address: "d*****@example.test" });
    const store = new CommunicationAdminStore({ user: admin, deliveries: [failed, delivered] });
    mockApi.use(communicationAdminModule(store));
    await page.goto(`${deliveryLogsPage.path}?status=failed`);

    await expect(deliveryLogsPage.row("f*****@example.test")).toBeVisible();
    await expect(deliveryLogsPage.row("d*****@example.test")).toHaveCount(0);
    await expect(page.getByText("Fees for December are due on the 10th.")).toHaveCount(0);

    await deliveryLogsPage.row("f*****@example.test").click();

    await expect(
      deliveryLogsPage.sheet.getByText("Fees for December are due on the 10th."),
    ).toBeVisible();
    await expect(deliveryLogsPage.sheet.getByText("Mailbox full.")).toBeVisible();
  });
});
