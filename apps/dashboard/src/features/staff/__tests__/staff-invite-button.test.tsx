import type { AuthenticatedUser } from "@schoolhub/types";
import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { Services } from "@/services";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";
import { buildUser, renderWithProviders } from "@/test-utils";

import { StaffInviteButton } from "../staff-invite-button";

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    staff: { inviteStaff: jest.fn() },
    staffRoles: { fetchAssignableRoles: jest.fn() },
  },
}));

const mockUseCurrentUser = jest.fn<{ data: AuthenticatedUser | undefined }, []>();
jest.mock("@/hooks/use-current-user", () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}));

const mockInviteStaff = Services.staff.inviteStaff as jest.MockedFunction<
  typeof Services.staff.inviteStaff
>;
const mockFetchAssignableRoles = Services.staffRoles.fetchAssignableRoles as jest.MockedFunction<
  typeof Services.staffRoles.fetchAssignableRoles
>;

function staffDetail(overrides: Partial<StaffDetailRecord> = {}): StaffDetailRecord {
  return {
    id: "st-1",
    user_id: null,
    employee_number: "EMP-001",
    first_name: "Ayesha",
    last_name: "Khan",
    gender: null,
    date_of_birth: null,
    photo_file_id: null,
    photo_url: null,
    staff_type: "teaching",
    campus_id: "c1",
    department_id: null,
    designation_id: null,
    designation_name: null,
    reports_to_staff_id: null,
    employment_type: null,
    employment_status: "active",
    joining_date: "2020-01-01",
    email: "ayesha@example.com",
    phone: "+92000000000",
    national_id: null,
    public_bio: null,
    address: null,
    sensitive_fields_visible: true,
    login_email: null,
    can_reset_mfa: false,
    ...overrides,
  };
}

function renderButton(staff: StaffDetailRecord) {
  return renderWithProviders(<StaffInviteButton staff={staff} name="Ayesha Khan" />);
}

/** The dialog's submit, once the roles are read. */
async function enabledSend() {
  const send = await screen.findByRole("button", { name: "Send invitation" });
  await waitFor(() => {
    expect(send).toBeEnabled();
  });
  return send;
}

describe("StaffInviteButton", () => {
  beforeEach(() => {
    mockUseCurrentUser.mockReturnValue({ data: buildUser(["staff.staff.update"]) });
    mockInviteStaff.mockReset();
    mockFetchAssignableRoles.mockResolvedValue([
      {
        id: "r-hr",
        slug: "hr_staff",
        name: "HR staff",
        description: "",
        grantable_scopes: ["all", "campus", "assigned"],
      },
    ]);
    (toast.success as jest.Mock).mockReset();
    (toast.error as jest.Mock).mockReset();
  });

  it("is hidden without staff.staff.update", () => {
    mockUseCurrentUser.mockReturnValue({ data: buildUser(["staff.staff.view"]) });
    renderButton(staffDetail());

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each(["resigned", "retired", "terminated"])("is hidden for a %s staff member", (status) => {
    renderButton(staffDetail({ employment_status: status }));

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("reads Send invitation when there is no login account yet", () => {
    renderButton(staffDetail({ user_id: null }));

    expect(
      screen.getByRole("button", { name: "Send invitation — Ayesha Khan" }),
    ).toBeInTheDocument();
  });

  it("reads Resend invitation once an account is linked, which may still be pending", () => {
    renderButton(staffDetail({ user_id: "u-9" }));

    expect(
      screen.getByRole("button", { name: "Resend invitation — Ayesha Khan" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Sends a new link if they haven't set a password yet."),
    ).toBeInTheDocument();
  });

  it("asks for a first role, then sends it with an Idempotency-Key and confirms", async () => {
    mockInviteStaff.mockResolvedValue(staffDetail({ user_id: "u-9" }));
    renderButton(staffDetail());
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /send invitation/i }));
    expect(mockInviteStaff).not.toHaveBeenCalled();
    const role = await screen.findByRole("combobox", { name: "Role" });
    await waitFor(() => {
      expect(role).toBeEnabled();
    });
    await user.click(role);
    await user.click(await screen.findByRole("option", { name: "HR staff" }));
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Invitation sent to Ayesha Khan.");
    });
    expect(mockInviteStaff).toHaveBeenCalledWith("st-1", expect.any(String), [
      { role_id: "r-hr", scope: "all" },
    ]);
  });

  it("starts a new Idempotency-Key after a server error", async () => {
    mockInviteStaff.mockRejectedValue(
      new ApiError({ code: "failed", message: "Failed.", status: 500, url: "/staff/st-1:invite" }),
    );
    renderButton(staffDetail({ user_id: "u-9" }));
    const user = userEvent.setup();

    for (const attempt of [1, 2]) {
      await user.click(screen.getByRole("button", { name: /resend invitation/i }));
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledTimes(attempt);
      });
    }

    const [first, second] = mockInviteStaff.mock.calls.map((call) => call[1]);
    expect(first).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it("can invite before the role is decided", async () => {
    mockInviteStaff.mockResolvedValue(staffDetail({ user_id: "u-9" }));
    renderButton(staffDetail());
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /send invitation/i }));
    await user.click(await enabledSend());

    await waitFor(() => {
      expect(mockInviteStaff).toHaveBeenCalledWith("st-1", expect.any(String), []);
    });
  });

  it("can't send before the roles are read, and offers a retry when that fails", async () => {
    mockFetchAssignableRoles.mockRejectedValueOnce(new Error("offline"));
    renderButton(staffDetail());
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /send invitation/i }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("button", { name: "Send invitation" })).toBeDisabled();
    await user.click(retry);

    expect(await screen.findByRole("combobox", { name: "Role" })).toBeInTheDocument();
    expect(await enabledSend()).toBeEnabled();
  });

  it("keeps the dialog open with the reason when the first invite is refused", async () => {
    mockInviteStaff.mockRejectedValue(
      new ApiError({
        code: "email_in_use",
        message: "Refused.",
        status: 409,
        url: "/staff/st-1:invite",
      }),
    );
    renderButton(staffDetail());
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /send invitation/i }));
    await user.click(await enabledSend());

    expect(
      await screen.findByText(
        "This email belongs to another account. Change the staff member's email first.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each([
    ["already_active", "This staff member has already set up their account."],
    [
      "email_in_use",
      "This email belongs to another account. Change the staff member's email first.",
    ],
  ])("explains a 409 %s", async (code, message) => {
    mockInviteStaff.mockRejectedValue(
      new ApiError({ code, message: "Refused.", status: 409, url: "/staff/st-1:invite" }),
    );
    renderButton(staffDetail({ user_id: "u-9" }));

    await userEvent.setup().click(screen.getByRole("button", { name: /resend invitation/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(message);
    });
  });
});
