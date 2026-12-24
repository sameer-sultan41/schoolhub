import { screen, waitFor, within } from "@testing-library/react";

import { Services } from "@/services";
import { HR_CAMPUS_ID, lopRow } from "@/services/modules/hr-reports/__tests__/hr-reports-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { LopScreen } from "../lop-screen";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (d: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      dashboard: ["fetchCampuses"],
      hrReports: ["fetchLopSummary"],
    }),
);

const fetchLopSummary = mocked(Services.hrReports.fetchLopSummary);

describe("LopScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked(Services.dashboard.fetchCampuses).mockResolvedValue([
      { id: HR_CAMPUS_ID, name: "Main campus" },
    ]);
    fetchLopSummary.mockResolvedValue([lopRow()]);
  });

  it("reads the range and campus from the URL, and lists unpaid days per staff member", async () => {
    setUrl(`/hr/lop?from=2026-11-01&to=2026-11-30&campus=${HR_CAMPUS_ID}`);
    renderWithProviders(<LopScreen />);

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Hina Aslam")).toBeInTheDocument();
    expect(within(table).getByText("3.5")).toBeInTheDocument();
    expect(fetchLopSummary).toHaveBeenCalledWith({
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      campusId: HR_CAMPUS_ID,
    });
  });

  it("asks for nothing while the range runs backwards, and says why", async () => {
    setUrl("/hr/lop?from=2026-11-30&to=2026-11-01");
    renderWithProviders(<LopScreen />);

    expect(
      await screen.findByText(/Choose a start date on or before the end date/),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(mocked(Services.dashboard.fetchCampuses)).toHaveBeenCalled();
    });
    expect(fetchLopSummary).not.toHaveBeenCalled();
  });
});
