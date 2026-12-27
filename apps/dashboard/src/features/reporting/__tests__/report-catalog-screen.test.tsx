import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ReportCatalogScreen } from "@/features/reporting/catalog/report-catalog-screen";
import {
  byMethod,
  gradeDistribution,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { urlParam } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import { fetchReports, refusal, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const titles = () => screen.getAllByRole("link").map((link) => link.textContent);

describe("ReportCatalogScreen", () => {
  beforeEach(() => {
    stubReporting("/reports");
    fetchReports.mockResolvedValue([byMethod(), gradeDistribution()]);
  });

  it("groups the reports by area, each linking to its own page", async () => {
    renderWithProviders(<ReportCatalogScreen />);

    const exams = await screen.findByRole("region", { name: "Exams" });
    expect(exams).toHaveTextContent("Grade distribution");
    expect(exams).not.toHaveTextContent("Fee collection");
    expect(screen.getByRole("region", { name: "Fees and finance" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Library" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fee collection by payment method" })).toHaveAttribute(
      "href",
      "/reports/fees.collection-by-method",
    );
  });

  it("lists a report newer than this build under its server title", async () => {
    fetchReports.mockResolvedValue([
      { ...byMethod(), key: "website.visits" as never, title: "Website visits" },
    ]);
    renderWithProviders(<ReportCatalogScreen />);

    const other = await screen.findByRole("region", { name: "Other reports" });
    expect(other).toHaveTextContent("Website visits");
  });

  it("searches names and descriptions, and keeps the search in the address", async () => {
    renderWithProviders(<ReportCatalogScreen />);
    await screen.findByRole("region", { name: "Exams" });

    await userEvent.setup().type(screen.getByRole("textbox", { name: "Search reports" }), "GRADE");

    await waitFor(() => {
      expect(titles()).toEqual(["Grade distribution"]);
    });
    expect(urlParam("search")).toBe("GRADE");
  });

  it.each(["\u{1F600}", "\u0627\u0645\u062A\u062D\u0627\u0646", "a\u200Bb", "x".repeat(300)])(
    "says nothing matches %j",
    async (search) => {
      stubReporting(`/reports?search=${encodeURIComponent(search)}`);
      fetchReports.mockResolvedValue([byMethod()]);
      renderWithProviders(<ReportCatalogScreen />);

      expect(await screen.findByText("No report matches your search")).toBeInTheDocument();
    },
  );

  it("says so when the viewer can run no report", async () => {
    fetchReports.mockResolvedValue([]);
    renderWithProviders(<ReportCatalogScreen />);

    expect(await screen.findByText("No reports for you yet")).toBeInTheDocument();
  });

  it.each([
    [403, "module_disabled", "This is turned off for your school"],
    [403, "permission_denied", "You don't have access to this"],
  ])("explains a %i %s, with no Retry", async (status, code, title) => {
    fetchReports.mockRejectedValue(refusal(status, code));
    renderWithProviders(<ReportCatalogScreen />);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("retries after the network failed", async () => {
    fetchReports.mockRejectedValueOnce(refusal(0, "network_error"));
    renderWithProviders(<ReportCatalogScreen />);

    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("region", { name: "Exams" })).toBeInTheDocument();
  });
});
