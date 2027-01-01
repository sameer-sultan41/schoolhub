import { screen, waitFor } from "@testing-library/react";

import { ApiError, Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";

import {
  JOB_ID,
  renderInvitations,
  sendingJob,
  stubInvitations,
  tick,
} from "./invitations-test-support";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);
jest.mock("@/services", () =>
  jest
    .requireActual<{ invitationsServicesMock: () => unknown }>("./invitations-services-mock")
    .invitationsServicesMock(),
);
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const fetchJob = mocked(Services.jobs.fetchJob);
const RESULT = {
  total: 6,
  invited: 2,
  skipped: 2,
  failed: 1,
  not_attempted: 1,
  reasons: { changed: 2, not_delivered: 1 },
  rows: [],
};

/** The user every test signs in as, whose key the page stores its job under. */
async function storeJob() {
  const user = await Services.auth.fetchCurrentUser();
  window.sessionStorage.setItem(`schoolhub:portal-invitations-job:${user.id}`, JOB_ID);
}

describe("the sending job", () => {
  beforeEach(async () => {
    stubInvitations();
    await storeJob();
  });

  it("the result lists each reason", async () => {
    fetchJob.mockResolvedValue(sendingJob({ status: "succeeded", progress: 100, result: RESULT }));
    renderInvitations();

    expect(await screen.findByText("2 parents invited")).toBeInTheDocument();
    expect(
      screen.getByText("2 whose details changed after you checked them. Check them again."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("1 whose email could not be sent. They are under To send again."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("1 parent was not reached. Select them and send again."),
    ).toBeInTheDocument();
  });

  it("a running job is picked up after a reload, and holds back the next batch", async () => {
    const { user } = renderInvitations();

    expect(await screen.findByText(/^40% done/)).toBeInTheDocument();
    expect(fetchJob).toHaveBeenCalledWith(JOB_ID);
    await user.click(await tick("Ayesha Raza"));
    expect(screen.getByRole("button", { name: "Invite 1 parent" })).toBeDisabled();
  });

  it("an old running job can be dismissed", async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    fetchJob.mockResolvedValue(sendingJob({ created_at: twoHoursAgo, started_at: twoHoursAgo }));
    const { user } = renderInvitations();

    expect(await screen.findByText(/^We can't tell whether/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByText(/^We can't tell whether/)).not.toBeInTheDocument();
    await user.click(await tick("Ayesha Raza"));
    expect(screen.getByRole("button", { name: "Invite 1 parent" })).toBeEnabled();
  });

  it("a failed job hides the raw error and says how far it got", async () => {
    fetchJob.mockResolvedValue(
      sendingJob({ status: "failed", error: "Traceback: SMTPException", result: RESULT }),
    );
    renderInvitations();

    expect(await screen.findByText("The sending stopped before it finished.")).toBeInTheDocument();
    expect(screen.getByText("2 parents invited")).toBeInTheDocument();
    expect(screen.queryByText(/Traceback|SMTP/)).not.toBeInTheDocument();
  });

  it("a failed job with no count does not claim that nobody was invited", async () => {
    fetchJob.mockResolvedValue(sendingJob({ status: "failed" }));
    renderInvitations();

    expect(await screen.findByText("The sending stopped before it finished.")).toBeInTheDocument();
    expect(screen.queryByText(/parents? invited/)).not.toBeInTheDocument();
  });

  it("a read that fails on the way can be tried again", async () => {
    fetchJob.mockRejectedValueOnce(
      new ApiError({ code: "server_error", message: "No.", status: 503, url: "/jobs/job-1" }),
    );
    const { user } = renderInvitations();

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText(/^40% done/)).toBeInTheDocument();
  });

  it("reloads the list once the job has ended", async () => {
    fetchJob.mockResolvedValue(sendingJob({ status: "succeeded", progress: 100, result: RESULT }));
    renderInvitations();
    await screen.findByText("2 parents invited");

    await waitFor(() => {
      expect(
        mocked(Services.guardianInvitations.fetchInvitationPage).mock.calls.length,
      ).toBeGreaterThan(1);
    });
  });

  it("a job that can no longer be read does not claim that it stopped", async () => {
    fetchJob.mockRejectedValue(
      new ApiError({ code: "not_found", message: "No.", status: 404, url: "/jobs/job-1" }),
    );
    const { user } = renderInvitations();

    expect(await screen.findByText(/^We can't tell whether/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("tabpanel")).toHaveFocus();
  });
});
