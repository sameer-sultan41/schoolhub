import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type AssignableRole, type StaffRole } from "@/services";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";
import { queryKeys } from "@/lib/query-client";
import { buildUser, renderWithClient, setMatchesMobile } from "@/test-utils";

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
    can_manage: true,
    created_at: "2026-09-01T00:00:00Z",
    ...overrides,
  };
}

function renderSection(overrides: Partial<StaffDetailRecord> = {}) {
  const staff = {
    id: "st-1",
    user_id: "u-9",
    employment_status: "active",
    email: "ayesha@example.com",
    login_email: "ayesha@example.com",
    can_reset_mfa: false,
    ...overrides,
  } as StaffDetailRecord;
  return renderWithClient(<StaffRolesSection staff={staff} name="Ayesha Khan" />);
}

/** A refusal as the API sends it: its English reason rides in a `non_field` detail. */
function refusal(code: string, status = 409) {
  return new ApiError({
    code,
    message: "Server text.",
    status,
    url: "/staff/st-1/roles",
    details: [{ field: "non_field", issue: "Server text." }],
  });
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
    roles.fetchStaffRoles.mockResolvedValue([held(HR), held(TEACHER, { can_manage: false })]);
    fetchCampuses.mockResolvedValue([{ id: "c-north", name: "North" }] as Awaited<
      ReturnType<typeof Services.dashboard.fetchCampuses>
    >);
  });

  it.each<[string, PermissionKey[], Partial<StaffDetailRecord>]>([
    ["the viewer lacks the key", ["staff.staff.view"], {}],
    ["there is no account", ["staff.staff.update"], { user_id: null }],
    ["they have left", ["staff.staff.update"], { employment_status: "resigned" }],
  ])("is absent when %s", (_case, keys, staff) => {
    mockUseCurrentUser.mockReturnValue({ data: buildUser(keys) });
    renderSection(staff);

    expect(screen.queryByRole("region", { name: "Roles" })).not.toBeInTheDocument();
    expect(roles.fetchStaffRoles).not.toHaveBeenCalled();
  });

  it("lists every role, with actions only on those the server lets the viewer change", async () => {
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
    roles.removeStaffRole.mockRejectedValue(refusal("last_school_owner"));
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

  it("removes a role, reads the list again and moves the focus to what is left", async () => {
    roles.fetchStaffRoles.mockResolvedValueOnce([held(HR)]).mockResolvedValue([]);
    roles.removeStaffRole.mockResolvedValue(undefined);
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove HR staff" }));
    await user.click(await screen.findByRole("button", { name: "Remove role" }));

    expect(await screen.findByText(/No role yet/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add role" })).toHaveFocus();
    });
  });

  it("reads the list again when someone else removed the role first", async () => {
    roles.fetchStaffRoles.mockResolvedValueOnce([held(HR)]).mockResolvedValue([]);
    roles.removeStaffRole.mockRejectedValue(refusal("not_found", 404));
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Remove HR staff" }));
    await user.click(await screen.findByRole("button", { name: "Remove role" }));

    expect(await screen.findByText("Server text.")).toBeInTheDocument();
    expect(await screen.findByText(/No role yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add role" })).toHaveFocus();
    });
  });

  it("words a repeated role for the reader, not with the server's text", async () => {
    roles.giveStaffRole.mockRejectedValue(refusal("role_already_assigned"));
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add role" }));
    await pick(user, "Role", "HR staff");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("This person already holds this role with the same access."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Server text.")).not.toBeInTheDocument();
  });

  it("holds the form open until the server has answered", async () => {
    roles.giveStaffRole.mockReturnValue(new Promise(() => {}));
    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Add role" }));
    await pick(user, "Role", "HR staff");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    });
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("refreshes what the viewer may do only when the roles are their own", async () => {
    roles.changeStaffRoleScope.mockResolvedValue(held(HR));
    for (const [userId, times] of [
      ["u-9", 0],
      ["user-1", 1],
    ] as const) {
      const { queryClient, unmount } = renderSection({ user_id: userId });
      const invalidate = jest.spyOn(queryClient, "invalidateQueries");
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Change what HR staff covers" }));
      const save = await screen.findByRole("button", { name: "Save" });
      await waitFor(() => {
        expect(save).toBeEnabled();
      });
      await user.click(save);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      const refreshed = invalidate.mock.calls.filter(
        ([filters]) =>
          JSON.stringify(filters?.queryKey) === JSON.stringify(queryKeys.currentUser()),
      );
      expect(refreshed).toHaveLength(times);
      unmount();
    }
  });

  it("warns when the account signs in with another address than the record's", async () => {
    renderSection({ login_email: "someone.else@example.com" });

    expect(
      await screen.findByText(/This account signs in as someone\.else@example\.com/),
    ).toBeInTheDocument();
  });

  it("says nothing about the address when only its case differs", async () => {
    renderSection({ login_email: "Ayesha@Example.com" });

    await screen.findByText("HR staff");
    expect(screen.queryByText(/This account signs in as/)).not.toBeInTheDocument();
  });

  it("opens the role form as a drawer on a phone", async () => {
    setMatchesMobile(true);
    try {
      renderSection();
      await userEvent.setup().click(await screen.findByRole("button", { name: "Add role" }));

      expect(await screen.findByRole("dialog", { name: "Give Ayesha Khan a role" })).toBeVisible();
    } finally {
      setMatchesMobile(false);
    }
  });
});
