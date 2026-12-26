import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DeliveryPage } from "@/features/reporting/deliveries/delivery-page";
import type * as HelpersModule from "@/lib/helpers";
import { Services } from "@/services";
import {
  DELIVERY_ID,
  reportDelivery,
} from "@/services/modules/reporting/deliveries/__tests__/deliveries-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import { asUser, refusal, SCHEDULER, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const mockDownloadFile = jest.fn();
jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<typeof HelpersModule>("@/lib/helpers"),
  downloadFile: (url: string) => {
    mockDownloadFile(url);
  },
}));

const fetchDelivery = mocked(Services.reportDeliveries.fetchDelivery);
const fetchDeliveryDownloadUrl = mocked(Services.reportDeliveries.fetchDeliveryDownloadUrl);

const ON_SCREEN = "/reports/fees.collection-by-method?period=custom&from=2026-11-01&to=2026-11-30";

function renderPage() {
  renderWithProviders(<DeliveryPage deliveryId={DELIVERY_ID} />);
  return userEvent.setup();
}

const findOpenLink = () => screen.findByRole("link", { name: "Open the report on screen" });

describe("DeliveryPage", () => {
  beforeEach(() => {
    stubReporting(`/reports/deliveries/${DELIVERY_ID}`);
    asUser(SCHEDULER);
    fetchDelivery.mockResolvedValue(reportDelivery());
  });

  it("downloads the file, and shows when it came on the school's clock", async () => {
    fetchDeliveryDownloadUrl.mockResolvedValue("https://files.test/report.pdf");
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mockDownloadFile).toHaveBeenCalledWith("https://files.test/report.pdf");
    });
    expect(await screen.findByText(/Dec 21, 2026, 7:31\sAM/)).toBeInTheDocument();
  });

  it.each([
    ["none", /sent without a file/],
    ["expired", /no longer kept/],
    ["access_changed", /What you may see has changed/],
  ] as const)("delivery without a file opens the report on screen (%s)", async (file, reason) => {
    fetchDelivery.mockResolvedValue(reportDelivery({ file }));
    renderPage();

    expect(await findOpenLink()).toHaveAttribute("href", ON_SCREEN);
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  });

  it("says the file is gone when it went after the page was read", async () => {
    fetchDeliveryDownloadUrl.mockRejectedValue(refusal(404, "not_found"));
    const user = renderPage();
    const download = await screen.findByRole("button", { name: "Download" });
    fetchDelivery.mockResolvedValue(reportDelivery({ file: "expired" }));

    await user.click(download);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    });
    expect(screen.getAllByText(/no longer kept/)).toHaveLength(1);
    expect(mockDownloadFile).not.toHaveBeenCalled();
  });

  // The API answers `access_changed` by then; this is a delivery read just before.
  it("offers no download when the export key went after the delivery was read", async () => {
    asUser(["reports.report.run", "school.settings.view"]);
    renderPage();

    expect(await findOpenLink()).toBeInTheDocument();
    expect(await screen.findByText(/no longer lets you download/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  });

  it("says a delivery sent to someone else was not found", async () => {
    fetchDelivery.mockRejectedValue(refusal(404, "not_found"));
    renderPage();

    expect(await screen.findByText("Scheduled report not found")).toBeInTheDocument();
  });
});
