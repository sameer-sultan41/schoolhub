import { screen } from "@testing-library/react";
import { buildUser, renderWithProviders } from "@/test-utils";
import { Services } from "@/services";
import { Highlights } from "../highlights";
import { SERVER_ERROR_TEXT, serverError } from "./dashboard-test-support";

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    dashboard: { fetchDashboardOverview: jest.fn() },
  },
}));

const mockFetchDashboardOverview = Services.dashboard.fetchDashboardOverview as jest.MockedFunction<
  typeof Services.dashboard.fetchDashboardOverview
>;

const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const OVERVIEW = {
  students: 1280,
  staff: 97,
  classes: 12,
  sections: 34,
  subjects: 8,
  campuses: 3,
};

describe("Highlights", () => {
  beforeEach(() => {
    mockFetchDashboardOverview.mockReset();
    mockFetchCurrentUser.mockReset().mockResolvedValue(buildUser(["students.student.view"]));
  });

  it("shows a skeleton while the overview is in flight", () => {
    mockFetchDashboardOverview.mockReturnValue(new Promise(() => undefined));
    const { container } = renderWithProviders(<Highlights limit={3} />);

    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });

  it("shows the enrolled-students headline and caps the row list at `limit`", async () => {
    mockFetchDashboardOverview.mockResolvedValue(OVERVIEW);

    renderWithProviders(<Highlights limit={2} />);

    expect(await screen.findByText("1,280")).toBeInTheDocument();
    // "Classes" also appears in the segment legend above the row list, so it's not a
    // reliable marker for "did the row render" — "Staff" and "Campuses" only ever
    // appear in the row list, which is what limit={2} actually caps.
    expect(await screen.findByText("Staff")).toBeInTheDocument();
    expect(screen.queryByText("Campuses")).not.toBeInTheDocument();
  });

  it("omits the segmented bar rather than dividing by zero when every segment is empty", async () => {
    mockFetchDashboardOverview.mockResolvedValue({
      students: 0,
      staff: 0,
      classes: 0,
      sections: 0,
      subjects: 0,
      campuses: 0,
    });

    const { container } = renderWithProviders(<Highlights limit={3} />);

    await screen.findByText("Reference Overview");
    // The bar segments are the only elements with an inline width style — the legend
    // (BadgeDot + label) below them stays regardless, so a class-based query would
    // match both and prove nothing.
    expect(container.querySelectorAll('div[style*="width"]')).toHaveLength(0);
  });

  it("shows the API's error rather than fabricated counts when the fetch fails", async () => {
    mockFetchDashboardOverview.mockRejectedValue(serverError());

    renderWithProviders(<Highlights limit={3} />);

    expect(await screen.findByText(SERVER_ERROR_TEXT)).toBeInTheDocument();
    expect(screen.getByText("Reference Overview")).toBeInTheDocument();
    expect(screen.queryByText("Enrolled students")).not.toBeInTheDocument();
  });

  it("leaves the student count out for a viewer who may not read students", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([]));
    mockFetchDashboardOverview.mockResolvedValue({ ...OVERVIEW, students: null });

    renderWithProviders(<Highlights limit={3} />);

    expect(await screen.findByText("97")).toBeInTheDocument();
    expect(screen.queryByText("Enrolled students")).not.toBeInTheDocument();
  });
});
