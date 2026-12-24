import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  interviewPage,
  interviewRecord,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { InterviewsList } from "../interviews-list";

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
      recordInterviewResult: jest.fn(),
      cancelInterview: jest.fn(),
      rescheduleInterview: jest.fn(),
    },
    staff: { fetchInterviewerOptions: jest.fn() },
  },
}));

const interviews = jest.mocked(Services.interviews);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const VIEW_KEYS: PermissionKey[] = ["admissions.interview.view"];
const FIRST = interviewRecord({ id: "11111111-1111-4111-8111-111111111111" });
const SECOND = interviewRecord({
  id: "22222222-2222-4222-8222-222222222222",
  applicant_name: "Sara Khan",
  scheduled_at: "2027-01-21T09:00:00Z",
});

beforeEach(() => {
  setUrl("/admissions/interviews");
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(buildUser([...VIEW_KEYS, "admissions.interview.update"]));
  interviews.fetchInterviewPage.mockResolvedValue(interviewPage([SECOND, FIRST]));
});

describe("interviews screen", () => {
  it("interviews list grouped by date with record result dialog requiring score and recommendation when completed", async () => {
    interviews.recordInterviewResult.mockResolvedValue(FIRST);
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();

    // Two days apart by a day: two groups, the earlier first.
    const groups = await screen.findAllByRole("list");
    expect(groups).toHaveLength(2);
    const [firstDay, secondDay] = groups as [HTMLElement, HTMLElement];
    expect(within(firstDay).getByText(/Ali Raza/)).toBeInTheDocument();
    expect(within(secondDay).getByText(/Sara Khan/)).toBeInTheDocument();

    await user.click(within(firstDay).getByRole("button", { name: "Record result" }));
    const dialog = await screen.findByRole("dialog", { name: "Record result for Ali Raza" });

    // Completed (the default) needs a score and a recommendation.
    await user.click(within(dialog).getByRole("button", { name: "Save result" }));
    expect(await within(dialog).findAllByText("This field is required.")).toHaveLength(2);
    expect(interviews.recordInterviewResult).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Score"), "8.5");
    await user.click(within(dialog).getByRole("combobox", { name: "Recommendation" }));
    await user.click(await screen.findByRole("option", { name: "Recommend" }));
    await user.click(within(dialog).getByRole("button", { name: "Save result" }));

    await waitFor(() => {
      expect(interviews.recordInterviewResult).toHaveBeenCalledWith(FIRST.id, {
        status: "completed",
        score: "8.5",
        recommendation: "recommend",
        remarks: "",
      });
    });
  });

  it("hides the row actions from a viewer without interview.update and from a row the server leaves them off", async () => {
    interviews.fetchInterviewPage.mockResolvedValue(
      interviewPage([FIRST, { ...SECOND, status: "completed", allowed_actions: [] }]),
    );
    renderWithProviders(<InterviewsList />);
    await screen.findByText(/Sara Khan/);
    // Positive control: the scheduled row offers its three actions.
    expect(screen.getAllByRole("button", { name: "Record result" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Reschedule" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Cancel interview" })).toHaveLength(1);
  });

  it("offers no row actions without interview.update", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(VIEW_KEYS));
    renderWithProviders(<InterviewsList />);
    await screen.findByText(/Ali Raza/);
    expect(screen.queryByRole("button", { name: "Record result" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel interview" })).not.toBeInTheDocument();
  });
});

describe("interviews list paging and URL state", () => {
  function pagedInterviews(page: number) {
    return {
      items: [FIRST],
      pagination: { page, page_size: 10, total_count: 25, total_pages: 3 },
    };
  }

  it("pages through the URL and asks for the latest interviews first", async () => {
    interviews.fetchInterviewPage.mockImplementation((query) =>
      Promise.resolve(pagedInterviews(query?.page ?? 1)),
    );
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();

    await screen.findByText(/Ali Raza/);
    expect(interviews.fetchInterviewPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10, ordering: "-scheduled_at" }),
    );
    await user.click(await screen.findByRole("button", { name: "Go to page 2" }));
    await waitFor(() => {
      expect(interviews.fetchInterviewPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 10 }),
      );
    });
    expect(window.location.search).toBe("?page=2");
  });

  it("reads the status filter from the address and writes a change back", async () => {
    setUrl("/admissions/interviews?status=completed");
    renderWithProviders(<InterviewsList />);
    const user = userEvent.setup();

    await screen.findByText(/Ali Raza/);
    expect(interviews.fetchInterviewPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "completed" }),
    );
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Scheduled" }));
    await waitFor(() => {
      expect(window.location.search).toBe("?status=scheduled");
    });
  });
});
