import { ApiError } from "@schoolhub/api-client";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { toast } from "sonner";

import ur from "../../../../messages/ur.json";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { DeleteStaffDialog } from "../delete-staff-dialog";

jest.mock("@/services", () => {
  const fixtures = jest.requireActual<{
    servicesMock: (domains: Record<string, readonly string[]>) => unknown;
  }>("@/test-fixtures/services-mock");
  return fixtures.servicesMock({ staff: ["deleteStaff"] });
});
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const deleteStaff = mocked(Services.staff.deleteStaff);

function renderDialog() {
  const onOpenChange = jest.fn();
  const { queryClient } = renderWithClient(
    <DeleteStaffDialog onOpenChange={onOpenChange} staffId="rec-1" name="Ayesha Khan" />,
  );
  return { onOpenChange, invalidate: jest.spyOn(queryClient, "invalidateQueries") };
}

const confirmButton = () => screen.getByRole("button", { name: "Delete" });

beforeEach(() => {
  deleteStaff.mockReset().mockResolvedValue(undefined);
  mocked(toast.success).mockReset();
});

describe("DeleteStaffDialog", () => {
  it("says it is for mistakes, and names Exit for someone who has left", () => {
    renderDialog();

    expect(screen.getByRole("alertdialog", { name: "Delete Ayesha Khan?" })).toHaveTextContent(
      /added by mistake.*use Exit instead/,
    );
  });

  it("deletes, closes, toasts, and refreshes the module and the dashboard home", async () => {
    const { onOpenChange, invalidate } = renderDialog();

    await userEvent.setup().click(confirmButton());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(deleteStaff).toHaveBeenCalledWith("rec-1");
    expect(toast.success).toHaveBeenCalledWith("Ayesha Khan deleted.");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("staff") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("dashboard") });
  });

  it("shows the server's refusal and stays open", async () => {
    const refusal =
      "Cannot delete this staff member. This staff member is set as a house master. Reassign that house first.";
    deleteStaff.mockRejectedValue(
      new ApiError({ code: "conflict", status: 409, url: "/staff/rec-1", message: refusal }),
    );
    const { onOpenChange, invalidate } = renderDialog();

    await userEvent.setup().click(confirmButton());

    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("translates a refusal that has a code of its own", async () => {
    const english = "A school needs at least one active owner.";
    deleteStaff.mockRejectedValue(
      new ApiError({
        code: "last_school_owner",
        status: 409,
        url: "/staff/rec-1",
        message: english,
      }),
    );
    renderWithClient(
      <NextIntlClientProvider locale="ur" messages={ur}>
        <DeleteStaffDialog onOpenChange={jest.fn()} staffId="rec-1" name="Ayesha Khan" />
      </NextIntlClientProvider>,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: ur.common.delete }));

    expect(await screen.findByText(ur.errors.last_school_owner)).toBeInTheDocument();
    expect(screen.queryByText(english)).not.toBeInTheDocument();
  });

  it("sends one request for a double click", async () => {
    const { onOpenChange } = renderDialog();
    const button = confirmButton();

    // Both clicks land before React can disable the button.
    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(deleteStaff).toHaveBeenCalledTimes(1);
  });
});
