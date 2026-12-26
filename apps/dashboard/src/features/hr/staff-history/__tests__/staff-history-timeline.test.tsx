import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  ResponsiveSheet,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { ApiError, Services, type StaffHistoryEvent } from "@/services";
import { StaffDetailTabs } from "@/features/staff/staff-detail-tabs";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders } from "@/test-utils";

import { StaffHistoryExtension } from "../staff-history-extension";
import { StaffHistoryTimeline } from "../staff-history-timeline";

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (d: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      auth: ["fetchCurrentUser"],
      staffHistory: ["fetchStaffHistory"],
    }),
);

const STAFF_ID = "b1111111-aaaa-4bbb-8ccc-000000000001";
const fetchStaffHistory = mocked(Services.staffHistory.fetchStaffHistory);

const HISTORY: StaffHistoryEvent[] = [
  { kind: "joined", date: "2024-08-01", detail: { employee_number: "EMP-0042" } },
  {
    kind: "designation_changed",
    date: "2025-09-01",
    detail: {
      from_id: null,
      from_name: "Teacher",
      to_id: null,
      to_name: "Head of Science",
      changed_by: null,
    },
  },
];

describe("StaffHistoryTimeline", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("lists the events in the API's order, each with its date and detail", async () => {
    fetchStaffHistory.mockResolvedValue(HISTORY);
    renderWithProviders(<StaffHistoryTimeline staffId={STAFF_ID} />);

    const timeline = await screen.findByRole("list", { name: "Employment history" });
    const items = within(timeline).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("August 1st, 2024");
    expect(items[0]).toHaveTextContent("Joined");
    expect(items[0]).toHaveTextContent("Employee number EMP-0042");
    expect(items[1]).toHaveTextContent("Designation changed");
    expect(items[1]).toHaveTextContent("From Teacher to Head of Science");
    expect(fetchStaffHistory).toHaveBeenCalledWith(STAFF_ID);
  });

  it("says so when there is no history yet", async () => {
    fetchStaffHistory.mockResolvedValue([]);
    renderWithProviders(<StaffHistoryTimeline staffId={STAFF_ID} />);

    expect(await screen.findByText("No history yet")).toBeInTheDocument();
  });

  it("tells a missing staff member apart from a failed load", async () => {
    fetchStaffHistory.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found", status: 404, url: "/staff" }),
    );
    renderWithProviders(<StaffHistoryTimeline staffId={STAFF_ID} />);

    expect(await screen.findByText("This staff member no longer exists.")).toBeInTheDocument();
  });
});

describe("StaffHistoryExtension", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchStaffHistory.mockResolvedValue(HISTORY);
  });

  function renderSheetBody() {
    renderWithProviders(
      <StaffHistoryExtension>
        <UserLoaded />
        <ResponsiveSheet open onOpenChange={jest.fn()}>
          <ResponsiveSheetContent closeLabel="Close">
            <ResponsiveSheetTitle>Staff member</ResponsiveSheetTitle>
            <StaffDetailTabs
              staffId={STAFF_ID}
              detailsLabel="Details"
              tabsLabel="Staff record sections"
              moreLabel="More"
              tabs={[]}
              details={<p>Profile</p>}
            />
          </ResponsiveSheetContent>
        </ResponsiveSheet>
      </StaffHistoryExtension>,
    );
  }

  it("adds a History tab for a viewer with both history keys", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["hr.staff-history.view", "staff.staff.view"]),
    );
    renderSheetBody();
    await screen.findByText(USER_LOADED);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("tab", { name: "History" }));

    expect(await screen.findByText("Employee number EMP-0042")).toBeInTheDocument();
  });

  it("adds no tab, and fetches nothing, without hr.staff-history.view", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(["staff.staff.view"]));
    renderSheetBody();
    await screen.findByText(USER_LOADED);

    expect(screen.getByText("Profile")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(fetchStaffHistory).not.toHaveBeenCalled();
  });
});
