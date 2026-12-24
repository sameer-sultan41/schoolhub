import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  applicationPage,
  applicationRecord,
  interviewPage,
  interviewRecord,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { InterviewsList } from "../interviews-list";
import { InterviewsToolbar } from "../interviews-toolbar";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    interviews: {
      fetchInterviewPage: jest.fn(),
      scheduleInterview: jest.fn(),
      recordInterviewResult: jest.fn(),
      cancelInterview: jest.fn(),
      rescheduleInterview: jest.fn(),
    },
    applications: { fetchApplicationPage: jest.fn() },
    staff: { fetchStaffDirectory: jest.fn() },
  },
}));

const interviews = jest.mocked(Services.interviews);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);
const INTERVIEW = interviewRecord();
const APPLICATION_ID = "ae5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b";
const STAFF_ID = "f5ae1f2a-3b4c-4d5e-8f6a-8b9c0d1e2f3b";

beforeEach(() => {
  setUrl("/admissions/interviews");
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(
    buildUser([
      "admissions.interview.view",
      "admissions.interview.update",
      "admissions.interview.create",
    ] as PermissionKey[]),
  );
  interviews.fetchInterviewPage.mockResolvedValue(interviewPage([INTERVIEW]));
  jest
    .mocked(Services.applications.fetchApplicationPage)
    .mockResolvedValue(applicationPage([applicationRecord({ status: "under_review" })]));
  jest
    .mocked(Services.staff.fetchStaffDirectory)
    .mockResolvedValue([{ id: STAFF_ID, first_name: "Mr", last_name: "Khan" }] as Awaited<
      ReturnType<typeof Services.staff.fetchStaffDirectory>
    >);
});

describe("interview dialogs", () => {
  it("records a no-show without a score", async () => {
    interviews.recordInterviewResult.mockResolvedValue(INTERVIEW);
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Record result" }));
    const dialog = await screen.findByRole("dialog", { name: "Record result for Ali Raza" });
    await user.click(within(dialog).getByRole("combobox", { name: "Outcome" }));
    await user.click(await screen.findByRole("option", { name: "No show" }));
    expect(within(dialog).queryByLabelText("Score")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save result" }));
    await waitFor(() => {
      expect(interviews.recordInterviewResult).toHaveBeenCalledWith(INTERVIEW.id, {
        status: "no_show",
        remarks: "",
      });
    });
  });

  it("cancels an interview after a confirmation", async () => {
    interviews.cancelInterview.mockResolvedValue(INTERVIEW);
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel interview" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(interviews.cancelInterview).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel interview" }));
    await waitFor(() => {
      expect(interviews.cancelInterview).toHaveBeenCalledWith(INTERVIEW.id);
    });
  });

  it("reschedules keeping the interviewer, then sends the new time", async () => {
    interviews.rescheduleInterview.mockResolvedValue(INTERVIEW);
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Reschedule" }));
    const dialog = await screen.findByRole("dialog", { name: "Reschedule interview" });
    await user.type(within(dialog).getByLabelText("Date and time"), "2027-02-01T10:00");
    await user.click(within(dialog).getByRole("button", { name: "Reschedule" }));
    await waitFor(() => {
      expect(interviews.rescheduleInterview).toHaveBeenCalledTimes(1);
    });
    const [id, input] = interviews.rescheduleInterview.mock.calls[0] ?? [];
    expect(id).toBe(INTERVIEW.id);
    expect(input).not.toHaveProperty("interviewer_id");
    expect(input).toMatchObject({ duration_minutes: 30, mode: "in_person", location: "Room 4" });
  });

  it("schedules an interview for an application under review", async () => {
    interviews.scheduleInterview.mockResolvedValue(INTERVIEW);
    renderWithProviders(<InterviewsToolbar />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Schedule interview" }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule an interview" });

    // Required fields first.
    await user.click(within(dialog).getByRole("button", { name: "Schedule" }));
    expect((await within(dialog).findAllByText("This field is required.")).length).toBeGreaterThan(
      0,
    );
    expect(interviews.scheduleInterview).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("combobox", { name: "Application" }));
    await user.click(await screen.findByRole("option", { name: /Ali Raza/ }));
    await user.click(within(dialog).getByRole("combobox", { name: "Interviewer" }));
    await user.click(await screen.findByRole("option", { name: "Mr Khan" }));
    await user.type(within(dialog).getByLabelText("Date and time"), "2027-02-01T10:00");
    await user.click(within(dialog).getByRole("button", { name: "Schedule" }));
    await waitFor(() => {
      expect(interviews.scheduleInterview).toHaveBeenCalledWith(
        expect.objectContaining({
          application_id: APPLICATION_ID,
          interviewer_id: STAFF_ID,
          duration_minutes: 30,
          mode: "in_person",
        }),
      );
    });
  });

  it("shows Schedule interview only to a viewer with interview.create", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["admissions.interview.view"]));
    const { unmount } = renderWithProviders(<InterviewsToolbar />);
    await screen.findByText("Interviews");
    expect(screen.queryByRole("button", { name: "Schedule interview" })).not.toBeInTheDocument();
    unmount();

    // Positive control: the creator sees it.
    mockFetchCurrentUser.mockResolvedValue(buildUser(["admissions.interview.create"]));
    renderWithProviders(<InterviewsToolbar />);
    expect(await screen.findByRole("button", { name: "Schedule interview" })).toBeInTheDocument();
  });
});
