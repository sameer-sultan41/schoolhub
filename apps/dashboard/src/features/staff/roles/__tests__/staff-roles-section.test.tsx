import type { AuthenticatedUser } from "@schoolhub/types";
import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type AssignableRole, type StaffRole } from "@/services";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";
import { buildUser, renderWithProviders } from "@/test-utils";

import { StaffRolesSection } from "../staff-roles-section";

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    dashboard: { fetchCampuses: jest.fn() },
    staffRoles: {
      fetchAssignableRoles: jest.fn(),
      fetchStaffRoles: jest.fn(),
      giveStaffRole: jest.fn(),
      changeStaffRoleScope: jest.fn(),
      removeStaffRole: jest.fn(),
    },
  },
}));

const mockUseCurrentUser = jest.fn<{ data: AuthenticatedUser | undefined }, []>();
jest.mock("@/hooks/use-current-user", () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}));

const roles = jest.mocked(Services.staffRoles);
const fetchCampuses = jest.mocked(Services.dashboard.fetchCampuses);

const HR: AssignableRole = {
  id: "r-hr",
  slug: "hr_staff",
  name: "HR staff",
  description: "",
  grantable_scopes: ["all", "campus", "assigned"],
};
const TEACHER: AssignableRole = {
  id: "r-teacher",
  slug: "teacher",
  name: "Teacher",
  description: "",
  grantable_scopes: [],
};

function held(role: AssignableRole, overrides: Partial<StaffRole> = {}): StaffRole {
  return {
    id: `held-${role.slug}`,
    role_id: role.id,
    role_slug: role.slug,
    role_name: role.name,
    scope: "all",
    campus_id: null,
    campus_name: null,
    created_at: "2026-09-01T00:00:00Z",
    ...overrides,
  };
}

function renderSection(overrides: Partial<StaffDetailRecord> = {}) {
  const staff = {
    id: "st-1",
    user_id: "u-9",
    employment_status: "active",
    ...overrides,
  } as StaffDetailRecord;
  return renderWithProviders(<StaffRolesSection staff={staff} name="Ayesha Khan" />);
}

async function pick(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  const select = await screen.findByRole("combobox", { name: label });
  await waitFor(() => {
    expect(select).toBeEnabled();
  });
  await user.click(select);
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("StaffRolesSection", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCurrentUser.mockReturnValue({ data: buildUser(["staff.staff.update"]) });
    roles.fetchAssignableRoles.mockResolvedValue([HR, TEACHER]);
    roles.fetchStaffRoles.mockResolvedValue([held(HR), held(TEACHER)]);
    fetchCampuses.mockResolvedValue([{ id: "c-north", name: "North" }] as Awaited<
      ReturnType<typeof Services.dashboard.fetchCampuses>
    >);
  });

  it.each([
    ["the viewer lacks the key", ["staff.staff.view"], {}],
    ["there is no account", ["staff.staff.update"], { user_id: null }],
    ["they have left", ["staff.staff.update"], { employment_status: "resigned" }],
  ])("is absent when %s", (_case, keys, staff) => {
    mockUseCurrentUser.mockReturnValue({ data: buildUser(keys) });
    renderSection(staff);

    expect(screen.queryByRole("region", { name: "Roles" })).not.toBeInTheDocument();
    expect(roles.fetchStaffRoles).not.toHaveBeenCalled();
  });

  it("lists every role, with actions only on those the viewer could give", async () => {
    renderSection();

    expect(await screen.findByText("HR staff")).toBeInTheDocument();
    expect(screen.getByText("Teacher")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Remove HR staff" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Teacher" })).not.toBeInTheDocument();
  });

  it("says so when they hold no role, and offers a retry when the read fails", async () => {
    roles.fetchStaffRoles.mockResolvedValueOnce([]);
    const { unmount } = renderSection();
    expect(await screen.findByText(/No role yet/)).toBeInTheDocument();
    unmount();

    roles.fetchStaffRoles.mockRejectedValue(new Error("offline"));
    renderSection();
    expect(await screen.findByText("The roles couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("gives a role at one campus and reads the list again", async () => {
    roles.giveStaffRole.mockResolvedValue(held(HR));
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add role" }));
    await pick(user, "Role", "HR staff");
    await pick(user, "Covers", "One campus");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(roles.giveStaffRole).not.toHaveBeenCalled(); // no campus yet
    await pick(user, "Campus", "North");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(roles.giveStaffRole).toHaveBeenCalledWith("st-1", {
        role_id: "r-hr",
        scope: "campus",
        campus_id: "c-north",
      });
    });
    await waitFor(() => {
      expect(roles.fetchStaffRoles).toHaveBeenCalledTimes(2);
    });
  });

  it("disables a role the viewer may not give, and says who can", async () => {
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add role" }));
    expect(await screen.findByText(/A school owner can give them/)).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Role" }));

    expect(await screen.findByRole("option", { name: "Teacher" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("changes only the scope of a held role, and warns what `assigned` leaves empty", async () => {
    roles.changeStaffRoleScope.mockResolvedValue(held(HR, { scope: "assigned" }));
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change what HR staff covers" }));
    await pick(user, "Covers", "Assigned classes and people");
    expect(screen.queryByRole("combobox", { name: "Role" })).not.toBeInTheDocument();
    expect(screen.getByText(/are still empty for this choice/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(roles.changeStaffRoleScope).toHaveBeenCalledWith("st-1", "held-hr_staff", {
        scope: "assigned",
      });
    });
  });

  it("asks before removing, and keeps the dialog open with the server's refusal", async () => {
    roles.removeStaffRole.mockRejectedValue(
      new ApiError({
        code: "last_school_owner",
        message: "Refused.",
        status: 409,
        url: "/staff/st-1/roles/held-hr_staff",
      }),
    );
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove HR staff" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove HR staff?" });
    expect(roles.removeStaffRole).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Remove role" }));

    expect(roles.removeStaffRole).toHaveBeenCalledWith("st-1", "held-hr_staff");
    expect(
      await within(dialog).findByText(/A school needs at least one active owner/),
    ).toBeInTheDocument();
  });
});
