import { ApiError } from "@schoolhub/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { Services } from "@/services";
import {
  ANNUAL_TYPE_ID,
  SICK_STAFF_TYPE_ID,
  STAFF_ATTACHMENT_ID,
  STUDENT_TYPE_ID,
  staffLeaveRecord,
  staffLeaveType,
} from "@/test-fixtures/hr-leave";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";

import { RequestFormDialog } from "../request-form-dialog";

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ myLeaveServicesMock: () => unknown }>("./my-leave-services-mock")
    .myLeaveServicesMock(),
);

const TYPES = [
  staffLeaveType(),
  staffLeaveType({ id: SICK_STAFF_TYPE_ID, name: "Sick leave", requires_attachment: true }),
  staffLeaveType({ id: STUDENT_TYPE_ID, name: "Exam leave", applies_to: "student" }),
  staffLeaveType({ id: "retired", name: "Old leave", is_active: false }),
];

const create = mocked(Services.staffLeaveRequests.createStaffLeave);

async function renderForm() {
  const onOpenChange = jest.fn();
  renderWithProviders(<RequestFormDialog open onOpenChange={onOpenChange} />);
  const user = userEvent.setup();
  await screen.findByRole("combobox", { name: "Leave type" });
  return { user, onOpenChange };
}

function fillDates(from: string, to: string) {
  fireEvent.change(screen.getByLabelText("From"), { target: { value: from } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: to } });
}

describe("RequestFormDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked(Services.leaveRequests.fetchLeaveTypes).mockResolvedValue(TYPES);
    create.mockReset();
    mocked(Services.files.uploadFile).mockReset();
  });

  it("offers only the active types a staff request can use", async () => {
    const { user } = await renderForm();

    await user.click(screen.getByRole("combobox", { name: "Leave type" }));

    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
      "Annual leave",
      "Sick leave",
    ]);
  });

  it("submit shows server field errors inline", async () => {
    create.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: "Invalid input.",
        status: 422,
        url: "/staff-leave-requests",
        details: [{ field: "end_date", issue: "Annual leave allows at most 5 consecutive days." }],
      }),
    );
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-03-10", "2099-03-20");
    await user.type(screen.getByLabelText("Reason"), "Travel");

    await user.click(screen.getByRole("button", { name: "Submit request" }));

    expect(
      await screen.findByText("Annual leave allows at most 5 consecutive days."),
    ).toBeInTheDocument();
    // Under the input it names, not only somewhere in the dialog.
    expect(screen.getByLabelText("To")).toHaveAccessibleDescription(
      "Annual leave allows at most 5 consecutive days.",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows a refusal that names no input as the form's own message", async () => {
    create.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: "No leave year covers 2099-09-01.",
        status: 422,
        url: "/staff-leave-requests",
        details: [{ field: "non_field", issue: "No leave year covers 2099-09-01." }],
      }),
    );
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-09-01", "2099-09-02");
    await user.type(screen.getByLabelText("Reason"), "Travel");

    await user.click(screen.getByRole("button", { name: "Submit request" }));

    expect(await screen.findByText("No leave year covers 2099-09-01.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("half-day toggle hidden for ranges", async () => {
    create.mockResolvedValue(staffLeaveRecord());
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");

    fillDates("2099-03-10", "2099-03-10");
    await pick(user, "Day part", "First half");

    // Widening to a range takes the choice away, and the half day with it.
    fillDates("2099-03-10", "2099-03-12");
    expect(screen.queryByRole("combobox", { name: "Day part" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Reason"), "Travel");
    await user.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: "2099-03-10",
          endDate: "2099-03-12",
          dayPart: "full",
        }),
      );
    });
  });

  it("offers the half day only once both dates are the same date", async () => {
    await renderForm();

    expect(screen.queryByRole("combobox", { name: "Day part" })).not.toBeInTheDocument();
    fillDates("2099-03-10", "2099-03-10");

    expect(await screen.findByRole("combobox", { name: "Day part" })).toBeInTheDocument();
  });

  it("double submit sends one request", async () => {
    // Never settles: the first submit is still in flight when the second arrives.
    create.mockReturnValue(new Promise(() => undefined));
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-03-10", "2099-03-11");
    await user.type(screen.getByLabelText("Reason"), "Travel");
    const submit = screen.getByRole("button", { name: "Submit request" });

    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => {
      expect(create).toHaveBeenCalled();
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["1.5", "Leave requested: 1.5 working days counted."],
    ["1.0", "Leave requested: 1 working day counted."],
  ])("says the server counted %s working days, then closes", async (daysCount, message) => {
    create.mockResolvedValue(staffLeaveRecord({ days_count: daysCount }));
    const { user, onOpenChange } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-03-10", "2099-03-11");
    await user.type(screen.getByLabelText("Reason"), "Travel");

    await user.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("asks for the document the type needs, uploaded under the staff purpose", async () => {
    mocked(Services.files.uploadFile).mockResolvedValue(STAFF_ATTACHMENT_ID);
    create.mockResolvedValue(staffLeaveRecord());
    const { user } = await renderForm();
    await pick(user, "Leave type", "Sick leave");
    fillDates("2099-03-10", "2099-03-10");
    await user.type(screen.getByLabelText("Reason"), "Fever");

    await user.click(screen.getByRole("button", { name: "Submit request" }));
    expect(
      await screen.findByText("This leave type needs a supporting document."),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    await user.upload(
      screen.getByLabelText("Supporting document (PDF, JPEG or PNG)"),
      new File(["x"], "note.pdf", { type: "application/pdf" }),
    );
    await screen.findByText("note.pdf");
    await user.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        leaveTypeId: SICK_STAFF_TYPE_ID,
        startDate: "2099-03-10",
        endDate: "2099-03-10",
        dayPart: "full",
        reason: "Fever",
        attachmentFileId: STAFF_ATTACHMENT_ID,
      });
    });
    expect(Services.files.uploadFile).toHaveBeenCalledWith(expect.any(File), "hr.leave-attachment");
  });

  it("shows a day-part refusal under the form when the field is hidden", async () => {
    create.mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "A half day must start and end on the same date.",
        status: 400,
        url: "/staff-leave-requests",
        details: [{ field: "day_part", issue: "A half day must start and end on the same date." }],
      }),
    );
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-03-10", "2099-03-11");
    await user.type(screen.getByLabelText("Reason"), "Travel");

    await user.click(screen.getByRole("button", { name: "Submit request" }));

    expect(
      await screen.findByText("A half day must start and end on the same date."),
    ).toBeInTheDocument();
  });

  it("sends the trimmed reason and no attachment for a type that needs none", async () => {
    create.mockResolvedValue(staffLeaveRecord());
    const { user } = await renderForm();
    await pick(user, "Leave type", "Annual leave");
    fillDates("2099-03-10", "2099-03-10");
    await user.type(screen.getByLabelText("Reason"), "  Travel  ");

    await user.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        leaveTypeId: ANNUAL_TYPE_ID,
        startDate: "2099-03-10",
        endDate: "2099-03-10",
        dayPart: "full",
        reason: "Travel",
        attachmentFileId: undefined,
      });
    });
  });
});
