import { onlineManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";

import { Services } from "@/services";
import { savedReport } from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import {
  asUser,
  findReportTable,
  refusal,
  renderRunner,
  runReport,
  SCHEDULER,
  stubReporting,
} from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const createSavedReport = mocked(Services.savedReports.createSavedReport);
const URL_LAST_MONTH = "/reports/fees.collection-by-method?period=last_month";

describe("saving the report on screen", () => {
  beforeEach(() => {
    stubReporting(URL_LAST_MONTH);
    asUser(SCHEDULER);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("keeps what was typed when it is saved offline, and says so at once", async () => {
    createSavedReport.mockRejectedValue(refusal(0, "network_error"));
    const user = renderRunner();
    await user.click(await screen.findByRole("button", { name: "Save report" }));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Fees");
    onlineManager.setOnline(false);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/We could not reach the server/)).toBeInTheDocument();
    expect(name).toHaveValue("Fees");
  });

  it("saves what was run, once, however often Save is pressed", async () => {
    let answer: (value: ReturnType<typeof savedReport>) => void = () => undefined;
    createSavedReport.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = renderRunner();
    await user.click(await screen.findByRole("button", { name: "Save report" }));
    const dialog = within(screen.getByRole("dialog", { name: "Save report" }));
    expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue(
      "Fee collection by payment method",
    );

    await user.dblClick(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createSavedReport).toHaveBeenCalledTimes(1);
    });
    expect(createSavedReport).toHaveBeenCalledWith({
      name: "Fee collection by payment method",
      report_key: "fees.collection-by-method",
      config: { filters: {}, period: { name: "last_month" } },
      visibility: "private",
      shared_role_id: null,
    });
    answer(savedReport());
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(runReport).toHaveBeenCalledTimes(1);
  });

  it.each(["\u{1F600}", "\u0641\u06CC\u0633", "a\u200Bb", "x".repeat(150)])(
    "saves the name %j as it was typed",
    async (name) => {
      createSavedReport.mockResolvedValue(savedReport({ name }));
      const user = renderRunner();
      await user.click(await screen.findByRole("button", { name: "Save report" }));
      const input = screen.getByRole("textbox", { name: "Name" });

      await user.clear(input);
      await user.click(input);
      await user.paste(name);
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(createSavedReport).toHaveBeenCalledWith(expect.objectContaining({ name }));
      });
    },
  );

  it("says that chosen dates stay fixed", async () => {
    stubReporting("/reports/fees.collection-by-method?period=custom&from=2026-11-01&to=2026-11-30");
    asUser(SCHEDULER);
    const user = renderRunner();
    await user.click(await screen.findByRole("button", { name: "Save report" }));

    expect(screen.getByText(/This report has fixed dates/)).toBeInTheDocument();
  });

  it("is not offered without the key", async () => {
    asUser(["reports.report.run", "school.settings.view"]);
    renderRunner();

    expect(await findReportTable()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save report" })).not.toBeInTheDocument();
  });
});
