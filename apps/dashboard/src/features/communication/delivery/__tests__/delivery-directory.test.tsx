import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type DeliveryLogRecord, type DeliveryLogRow } from "@/services";
import { cursorPage, lastArg, mocked, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { DeliveryDirectoryTable } from "../delivery-directory-table";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ deliveryServicesMock: () => unknown }>("./delivery-services-mock")
    .deliveryServicesMock(),
);

const listDeliveryLogs = mocked(Services.deliveryLogs.listDeliveryLogs);
const fetchDeliveryLog = mocked(Services.deliveryLogs.fetchDeliveryLog);
const fetchDeliverySummary = mocked(Services.deliveryLogs.fetchDeliverySummary);

const LOG_ID = "b1111111-1111-4111-8111-111111111111";
const NOTIFICATION_ID = "b2222222-2222-4222-8222-222222222222";
// `core.notifications.services.mask_address("parent@example.test")`: stored masked.
const MASKED = "p*****@example.test";

const ROW: DeliveryLogRow = {
  id: LOG_ID,
  notification: NOTIFICATION_ID,
  channel: "email",
  template_code: "attendance.absence-alert",
  provider: "ses",
  provider_message_id: "ses-123",
  recipient_address: MASKED,
  status: "failed",
  attempts: 3,
  last_attempt_at: "2026-11-30T08:05:00Z",
  delivered_at: null,
  created_at: "2026-11-30T08:00:00Z",
};
const DETAIL: DeliveryLogRecord = {
  ...ROW,
  subject: "Ayesha was absent",
  body: "Ayesha was absent today.",
  error_message: "SMTPRecipientsRefused: 550 mailbox full for p*****@example.test",
};

async function renderDelivery() {
  renderWithClient(<DeliveryDirectoryTable />);
  await screen.findAllByText(MASKED);
  return userEvent.setup();
}

describe("DeliveryDirectoryTable", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setUrl("/communication/delivery-logs");
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["communication.delivery-log.view"]),
    );
    listDeliveryLogs.mockResolvedValue(cursorPage([ROW]));
    fetchDeliveryLog.mockResolvedValue(DETAIL);
    fetchDeliverySummary.mockResolvedValue([{ group: "failed", count: 4 }]);
    mocked(Services.notificationTemplates.listPlatformTemplates).mockResolvedValue([]);
  });

  it("renders the masked address the list returns, and reads no row for the list", async () => {
    await renderDelivery();

    expect(rowOf(MASKED).getByText("Failed")).toBeInTheDocument();
    expect(fetchDeliveryLog).not.toHaveBeenCalled();
    expect(screen.queryByText("Ayesha was absent today.")).not.toBeInTheDocument();
  });

  it("the detail sheet fetches the row and shows its message", async () => {
    setUrl(`/communication/delivery-logs?id=${LOG_ID}`);
    await renderDelivery();

    expect(await screen.findByText("Ayesha was absent today.")).toBeInTheDocument();
    expect(
      screen.getByText("SMTPRecipientsRefused: 550 mailbox full for p*****@example.test"),
    ).toBeInTheDocument();
    expect(fetchDeliveryLog).toHaveBeenCalledWith(LOG_ID);
  });

  it("summary chips follow the filters", async () => {
    setUrl("/communication/delivery-logs?channel=sms&status=failed");
    await renderDelivery();

    expect(await screen.findByText("4")).toBeInTheDocument();
    expect(fetchDeliverySummary).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", status: "failed" }),
      "status",
    );
    expect(lastArg(listDeliveryLogs)).toEqual(
      expect.objectContaining({ channel: "sms", status: "failed" }),
    );
  });

  it("filters by notification from the detail link", async () => {
    setUrl(`/communication/delivery-logs?id=${LOG_ID}`);
    const user = await renderDelivery();

    await user.click(
      await screen.findByRole("button", { name: "Show every delivery of this notification" }),
    );

    await waitFor(() => {
      expect(lastArg(listDeliveryLogs)).toEqual(
        expect.objectContaining({ notificationId: NOTIFICATION_ID }),
      );
    });
    expect(urlParam("notification_id")).toBe(NOTIFICATION_ID);
    expect(urlParam("id")).toBeNull();
  });

  it("offers the template filter only with communication.template.view", async () => {
    await renderDelivery();

    expect(screen.queryByRole("combobox", { name: "Template" })).not.toBeInTheDocument();
    expect(Services.notificationTemplates.listPlatformTemplates).not.toHaveBeenCalled();
  });

  it("lists the template codes for a template viewer", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["communication.delivery-log.view", "communication.template.view"]),
    );
    await renderDelivery();

    expect(await screen.findByRole("combobox", { name: "Template" })).toBeInTheDocument();
  });

  it("no export button", async () => {
    await renderDelivery();

    expect(screen.queryByRole("button", { name: /export/i })).not.toBeInTheDocument();
  });
});
