import { ApiError } from "@schoolhub/api-client";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { DeleteStudentDialog } from "../delete-student-dialog";

jest.mock("@/services", () => {
  const fixtures = jest.requireActual<{
    servicesMock: (domains: Record<string, readonly string[]>) => unknown;
  }>("@/test-fixtures/services-mock");
  return fixtures.servicesMock({ students: ["deleteStudent"] });
});
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const deleteStudent = mocked(Services.students.deleteStudent);

function renderDialog() {
  const onOpenChange = jest.fn();
  const { queryClient } = renderWithClient(
    <DeleteStudentDialog onOpenChange={onOpenChange} studentId="rec-1" name="Ayesha Khan" />,
  );
  return { onOpenChange, invalidate: jest.spyOn(queryClient, "invalidateQueries") };
}

const confirmButton = () => screen.getByRole("button", { name: "Delete" });

beforeEach(() => {
  deleteStudent.mockReset().mockResolvedValue(undefined);
  mocked(toast.success).mockReset();
});

describe("DeleteStudentDialog", () => {
  it("says it is for mistakes, and names Withdraw for someone who has left", () => {
    renderDialog();

    expect(screen.getByRole("alertdialog", { name: "Delete Ayesha Khan?" })).toHaveTextContent(
      /added by mistake.*use Withdraw instead/,
    );
  });

  it("deletes, closes, toasts, and refreshes the module and the dashboard home", async () => {
    const { onOpenChange, invalidate } = renderDialog();

    await userEvent.setup().click(confirmButton());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(deleteStudent).toHaveBeenCalledWith("rec-1");
    expect(toast.success).toHaveBeenCalledWith("Ayesha Khan deleted.");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("students") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("dashboard") });
  });

  it("shows the server's refusal and stays open", async () => {
    const refusal = "Cannot delete this student: 1 fee invoice not fully paid, 4500.00 still owed.";
    deleteStudent.mockRejectedValue(
      new ApiError({ code: "conflict", status: 409, url: "/students/rec-1", message: refusal }),
    );
    const { onOpenChange, invalidate } = renderDialog();

    await userEvent.setup().click(confirmButton());

    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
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
    expect(deleteStudent).toHaveBeenCalledTimes(1);
  });
});
