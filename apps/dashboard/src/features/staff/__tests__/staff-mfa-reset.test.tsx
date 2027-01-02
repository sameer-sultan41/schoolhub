import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { accessTokenStore } from "@/lib/auth";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";
import { impersonationToken } from "@/test-fixtures/impersonation";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { StaffMfaReset } from "../staff-mfa-reset";

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ staff: ["resetStaffMfa"] }),
);

const ACTION = "Reset two-step sign-in — Ayesha Khan";

function renderReset(canReset = true) {
  const staff = { id: "st-1", can_reset_mfa: canReset } as StaffDetailRecord;
  return renderWithClient(<StaffMfaReset staff={staff} name="Ayesha Khan" />);
}

async function confirmReset() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: ACTION }));
  const dialog = within(await screen.findByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name: "Reset" }));
  return dialog;
}

describe("StaffMfaReset", () => {
  beforeEach(() => {
    mocked(Services.staff.resetStaffMfa).mockReset().mockResolvedValue(undefined);
  });

  it("is not offered when the API says this viewer can't", () => {
    renderReset(false);

    expect(screen.queryByRole("button", { name: ACTION })).not.toBeInTheDocument();
  });

  it("is not offered in a support session", () => {
    accessTokenStore.set(impersonationToken(), 1800);
    try {
      renderReset();

      expect(screen.queryByRole("button", { name: ACTION })).not.toBeInTheDocument();
    } finally {
      accessTokenStore.clear();
    }
  });

  it("resets only once confirmed, then reads the record again", async () => {
    const { queryClient } = renderReset();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: ACTION }));
    expect(await screen.findByText(/have them change it too/i)).toBeInTheDocument();
    expect(Services.staff.resetStaffMfa).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(Services.staff.resetStaffMfa).toHaveBeenCalledWith("st-1");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.detail("staff", "staff", "st-1"),
    });
  });

  it("keeps the dialog open and shows why it was refused", async () => {
    mocked(Services.staff.resetStaffMfa).mockRejectedValue(
      new ApiError({ code: "mfa_not_enabled", message: "x", status: 409, url: "/staff" }),
    );
    renderReset();

    const dialog = await confirmReset();

    expect(
      await dialog.findByText("Two-step sign-in is not on for this account."),
    ).toBeInTheDocument();
  });
});
