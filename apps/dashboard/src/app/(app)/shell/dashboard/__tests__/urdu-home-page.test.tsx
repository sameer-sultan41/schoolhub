// cspell:ignore عائشہ پنجم بلال احمد مرکزی
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import ur from "../../../../../../messages/ur.json";
import { Services } from "@/services";
import { effectiveSlotRecord } from "@/services/modules/timetable-slots/__tests__/timetable-slots-fixtures";
import { buildUser, renderWithProviders } from "@/test-utils";
import { DashboardPageContent } from "../dashboard-page-content";
import { serverError } from "./dashboard-test-support";

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

jest.mock("@/lib/preferences/preferences-cookies.client", () => ({
  writePreferenceCookie: jest.fn(),
}));

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    dashboard: { fetchDashboardOverview: jest.fn() },
    timetableSlots: { fetchMyTimetable: jest.fn() },
    schoolOrganization: { fetchAcademicSessions: jest.fn() },
    staff: { fetchStaffDirectory: jest.fn() },
    teacherAllocations: { fetchLoadSummary: jest.fn() },
  },
}));

jest.mock("react-apexcharts", () => ({
  __esModule: true,
  default: function MockApexChart({ series }: { series: { name: string }[] }) {
    return <div data-testid="apex-chart">{series[0]?.name}</div>;
  },
}));

const auth = jest.mocked(Services.auth);
const dashboard = jest.mocked(Services.dashboard);
const timetableSlots = jest.mocked(Services.timetableSlots);
const schoolOrganization = jest.mocked(Services.schoolOrganization);
const staff = jest.mocked(Services.staff);
const teacherAllocations = jest.mocked(Services.teacherAllocations);

const COUNTS = { students: 1280, staff: 97, classes: 12, sections: 34, subjects: 8, campuses: 3 };
const TEXT_ATTRIBUTES = ["aria-label", "placeholder", "title", "alt"];

/** Every text and accessible name in the page that has a Latin letter. The data below has none. */
function englishOnThePage(): string[] {
  const texts: (string | null)[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    // The scroll area puts its own stylesheet in the page.
    if (walker.currentNode.parentElement?.tagName !== "STYLE") {
      texts.push(walker.currentNode.textContent);
    }
  }
  for (const element of document.body.querySelectorAll("*")) {
    for (const name of TEXT_ATTRIBUTES) texts.push(element.getAttribute(name));
  }
  return texts.filter((text): text is string => text !== null && /[A-Za-z]/.test(text));
}

// No `reports.dashboard.view`, so no "Today" row: `formatDate` still names months in English there.
function renderInUrdu() {
  renderWithProviders(
    <NextIntlClientProvider locale="ur" messages={ur}>
      <DashboardPageContent />
    </NextIntlClientProvider>,
  );
}

describe("the home page in Urdu", () => {
  beforeEach(() => {
    auth.fetchCurrentUser.mockResolvedValue({
      ...buildUser(["students.student.view"]),
      full_name: "عائشہ خان",
    });
    dashboard.fetchDashboardOverview.mockResolvedValue(COUNTS);
    schoolOrganization.fetchAcademicSessions.mockResolvedValue([
      { id: "s-1", name: "2026-27", status: "active", is_current: true, end_date: "2027-03-31" },
    ]);
    teacherAllocations.fetchLoadSummary.mockResolvedValue([
      {
        staff_id: "a",
        name: "عائشہ خان",
        weekly_periods: 18,
        allocations: 4,
        norm: 30,
        over_norm: false,
      },
    ]);
    timetableSlots.fetchMyTimetable.mockResolvedValue([
      effectiveSlotRecord({
        day_of_week: (new Date().getDay() + 6) % 7,
        // Later than any time of day, so this class is still to come whenever the test runs.
        end_time: "24:00:00",
        section_name: "پنجم",
        subject_name: null,
        staff_name: null,
        room_name: "۱۲",
      }),
    ]);
    staff.fetchStaffDirectory.mockResolvedValue([
      {
        id: "st-1",
        first_name: "بلال",
        last_name: "احمد",
        designation_name: null,
        department_name: null,
        campus_name: "مرکزی",
        staff_type: "teaching",
        employment_status: "active",
        updated_at: "2026-09-01T12:00:00Z",
        photo_url: null,
      },
    ]);
  });

  it("has no English in any widget that has something to show", async () => {
    renderInUrdu();

    expect(await screen.findByText(ur.dashboard.staffTable.teaching)).toBeInTheDocument();
    expect(await screen.findByTestId("apex-chart")).toBeInTheDocument();
    expect(await screen.findByText(ur.timetable.fields.room)).toBeInTheDocument();
    expect(await screen.findByText(ur.dashboard.shape.staffMembers)).toBeInTheDocument();
    expect(screen.getByText(ur.dashboard.welcomeNote)).toBeInTheDocument();
    // Its clear button shows only once there is a search.
    const search = screen.getByPlaceholderText(ur.dashboard.staffTable.searchPlaceholder);
    await userEvent.type(search, "ب");
    expect(
      screen.getByRole("button", { name: ur.dashboard.staffTable.clearSearch }),
    ).toBeInTheDocument();
    expect(englishOnThePage()).toEqual([]);
  });

  it("has no English in a widget with nothing to show", async () => {
    teacherAllocations.fetchLoadSummary.mockResolvedValue([]);
    timetableSlots.fetchMyTimetable.mockResolvedValue([]);
    staff.fetchStaffDirectory.mockResolvedValue([]);
    renderInUrdu();

    expect(await screen.findByText(ur.dashboard.staffTable.emptyTitle)).toBeInTheDocument();
    expect(await screen.findByText(ur.dashboard.teacherLoad.emptyTitle)).toBeInTheDocument();
    expect(await screen.findByText(ur.dashboard.nextClass.noneTitle)).toBeInTheDocument();
    expect(englishOnThePage()).toEqual([]);
  });

  it("has no English when the API refuses every widget", async () => {
    auth.fetchCurrentUser.mockRejectedValue(serverError());
    dashboard.fetchDashboardOverview.mockRejectedValue(serverError());
    schoolOrganization.fetchAcademicSessions.mockRejectedValue(serverError());
    timetableSlots.fetchMyTimetable.mockRejectedValue(serverError());
    staff.fetchStaffDirectory.mockRejectedValue(serverError());
    renderInUrdu();

    expect(await screen.findByText(ur.dashboard.welcomeUnnamed)).toBeInTheDocument();
    // The counts are read by two widgets, the other three by one each.
    await waitFor(() => {
      expect(screen.getAllByText(ur.errors.server_error)).toHaveLength(5);
    });
    expect(englishOnThePage()).toEqual([]);
  });
});
