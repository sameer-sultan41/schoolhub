import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedUser } from "@schoolhub/types";

import { Services } from "@/services";
import type { StaffRow } from "@/services/modules/staff/staff-type";
import { buildUser, renderWithProviders, setMatchesMobile } from "@/test-utils";

import { StaffDetailSheet } from "../staff-detail-sheet";

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    staff: {
      fetchStaffById: jest.fn(),
    },
    staffRecords: { fetchStaffDocuments: jest.fn(() => Promise.resolve([])) },
  },
}));

// The invite button reads the signed-in user; this file's tests are about the sheet.
const mockUser: { current: AuthenticatedUser | undefined } = { current: undefined };
jest.mock("@/hooks/use-current-user", () => ({
  useCurrentUser: () => ({ data: mockUser.current }),
}));

const mockFetchStaffById = Services.staff.fetchStaffById as jest.MockedFunction<
  typeof Services.staff.fetchStaffById
>;

function staffRow(overrides: Partial<StaffRow> = {}): StaffRow {
  return {
    id: "st-1",
    userId: null,
    name: "Ayesha Khan",
    designation: "Senior Teacher",
    campus: "Main Campus",
    status: "active",
    updatedAt: "2026-09-20T00:00:00Z",
    photoUrl: null,
    ...overrides,
  };
}

// Typed from fetchStaffById so the fixture tracks what it actually returns.
function staffDetail(
  overrides: Partial<Awaited<ReturnType<typeof Services.staff.fetchStaffById>>> = {},
) {
  return {
    id: "st-1",
    user_id: null,
    employee_number: "EMP-0231",
    first_name: "Ayesha",
    last_name: "Khan",
    gender: "female",
    date_of_birth: "1990-04-29",
    photo_file_id: null,
    photo_url: null,
    staff_type: "teaching" as const,
    campus_id: "c-1",
    department_id: null,
    designation_id: null,
    designation_name: null,
    reports_to_staff_id: null,
    employment_type: "full_time",
    employment_status: "active",
    joining_date: "2022-01-01",
    email: "ayesha@example.com",
    phone: "+92-300-1234567",
    national_id: "42101-1234567-1",
    public_bio: null,
    address: null,
    sensitive_fields_visible: true,
    login_email: null,
    can_reset_mfa: false,
    ...overrides,
  };
}

describe("StaffDetailSheet", () => {
  beforeEach(() => {
    mockFetchStaffById.mockReset();
    mockUser.current = undefined;
  });

  it("renders nothing when no row is selected", () => {
    renderWithProviders(
      <StaffDetailSheet
        row={null}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(screen.queryByText("Ayesha Khan")).not.toBeInTheDocument();
  });

  it("shows the row's own summary fields immediately, with skeletons for the fetched ones", () => {
    // Never resolves, so the fetched fields stay as skeletons.
    mockFetchStaffById.mockReturnValue(new Promise(() => {}));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.getByText("Senior Teacher · Main Campus")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Last updated", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText("EMP-0231")).not.toBeInTheDocument();
  });

  it("shows every fetched field once the query resolves", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(await screen.findByText("EMP-0231")).toBeInTheDocument();
    expect(screen.getByText("ayesha@example.com")).toBeInTheDocument();
    expect(screen.getByText("+92-300-1234567")).toBeInTheDocument();
    expect(screen.getByText("Female")).toBeInTheDocument();
    expect(screen.getByText("Full time")).toBeInTheDocument();
    expect(screen.getByText("42101-1234567-1")).toBeInTheDocument();
    // date-fns "PPP" format for 2022-01-01.
    expect(screen.getByText("January 1st, 2022")).toBeInTheDocument();
  });

  it('shows "—" for a missing national ID or date of birth, never blank', async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail({ national_id: null, date_of_birth: null }));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await screen.findByText("EMP-0231");
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("says a personal field is hidden, not missing, when the server withholds it", async () => {
    mockFetchStaffById.mockResolvedValue(
      staffDetail({ national_id: null, date_of_birth: null, sensitive_fields_visible: false }),
    );

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await screen.findByText("EMP-0231");
    expect(screen.getAllByText("Hidden")).toHaveLength(2);
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("falls back to the raw joining-date string when it isn't a parseable date", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail({ joining_date: "not-a-date" }));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(await screen.findByText("not-a-date")).toBeInTheDocument();
  });

  it("shows the bio only when the record has one", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail({ public_bio: "Loves teaching maths." }));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(await screen.findByText("Loves teaching maths.")).toBeInTheDocument();
  });

  it("no bio block renders when the record has none", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail({ public_bio: null }));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await screen.findByText("EMP-0231");
    expect(screen.queryByText("Bio")).not.toBeInTheDocument();
  });

  it("shows an error message when the detail fetch fails", async () => {
    mockFetchStaffById.mockRejectedValue(new Error("network error"));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(await screen.findByText("Couldn't load full details. Try again.")).toBeInTheDocument();
  });

  it("Edit calls onEdit with the row's id", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onEdit = jest.fn();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={onEdit}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit" }));

    expect(onEdit).toHaveBeenCalledWith("st-1");
  });

  it("Exit calls onExit with the row's id and name", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onExit = jest.fn();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={onExit}
        onDelete={jest.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Exit" }));

    expect(onExit).toHaveBeenCalledWith("st-1", "Ayesha Khan");
  });

  it("Delete calls onDelete with the row's id and name", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onDelete = jest.fn();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={onDelete}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Delete" }));

    expect(onDelete).toHaveBeenCalledWith("st-1", "Ayesha Khan");
  });

  it("closing the sheet calls onOpenChange(false)", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onOpenChange = jest.fn();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={onOpenChange}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("StaffDetailSheet — mobile drawer", () => {
  beforeEach(() => {
    setMatchesMobile(true);
    mockFetchStaffById.mockReset();
  });

  afterEach(() => {
    setMatchesMobile(false);
  });

  it("renders as a Drawer, icon-only Edit/Exit buttons found by accessible name", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onEdit = jest.fn();
    const onExit = jest.fn();

    // baseElement, not container: the Drawer/Sheet portals its content to
    // document.body, which lands as a sibling of container (the render wrapper div),
    // never a descendant of it — container.querySelector can't reach portalled content.
    const { baseElement } = renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={onEdit}
        onExit={onExit}
        onDelete={jest.fn()}
      />,
    );
    await screen.findByText("EMP-0231");

    expect(baseElement.querySelector('[data-slot="drawer-content"]')).toBeInTheDocument();
    // Full "<action> <name>" accessible names, not the desktop panel's bare "Edit"/
    // "Exit" text — see staff-detail-sheet.tsx's own comment on why.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit Ayesha Khan" }));
    expect(onEdit).toHaveBeenCalledWith("st-1");

    await user.click(screen.getByRole("button", { name: "Exit Ayesha Khan" }));
    expect(onExit).toHaveBeenCalledWith("st-1", "Ayesha Khan");
  });

  it("offers Delete by its full name in the drawer", async () => {
    mockFetchStaffById.mockResolvedValue(staffDetail());
    const onDelete = jest.fn();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={onDelete}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Delete Ayesha Khan" }));

    expect(onDelete).toHaveBeenCalledWith("st-1", "Ayesha Khan");
  });

  it("adds the record tabs once the sheet is known to be the viewer's own", async () => {
    const me = buildUser(["staff.document.view", "staff.qualification.view"]);
    mockUser.current = me;
    mockFetchStaffById.mockResolvedValue(staffDetail({ user_id: me.id }));
    const user = userEvent.setup();

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Documents" }));
    expect(await screen.findByText("No documents uploaded yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Profile",
      "Documents",
      "Qualifications",
    ]);
  });

  it("adds none on a colleague's sheet for someone who only sees their own", async () => {
    mockUser.current = buildUser(["staff.document.view", "staff.qualification.view"]);
    mockFetchStaffById.mockResolvedValue(staffDetail({ user_id: "someone-else" }));

    renderWithProviders(
      <StaffDetailSheet
        row={staffRow()}
        canDelete={false}
        onOpenChange={jest.fn()}
        onEdit={jest.fn()}
        onExit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await screen.findByText("EMP-0231");
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});
