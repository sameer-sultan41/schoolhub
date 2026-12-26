import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { formatDate, todayIsoDate } from "@/lib/helpers";
import { Services, type AssignmentRecord } from "@/services";
import { addIsoDays } from "@/services/shared/transport";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { ASSIGNMENT_ID, assignmentRecord } from "@/test-fixtures/transport";

import {
  APPROVER_KEYS,
  expectRidersReread,
  MANAGER_KEYS,
  stubRides,
} from "../../__tests__/rides-test-support";
import {
  conflict,
  refusal,
  renderTransport,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { AssignmentsSection } from "../assignments-section";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{
      transportServicesMock: () => unknown;
    }>("../../__tests__/transport-services-mock")
    .transportServicesMock(),
);

const URL = "/transport/assignments";
const TODAY = todayIsoDate();
const TOMORROW = addIsoDays(TODAY, 1);
/** `buildUser`'s own id. */
const ME = "user-1";
const QUEUE = "Requests to approve";
const fetchPage = mocked(Services.transportAssignments.fetchAssignmentPage);
const approve = mocked(Services.transportAssignments.approveAssignment);
const reject = mocked(Services.transportAssignments.rejectAssignment);

const request = (overrides: Partial<AssignmentRecord> = {}) =>
  assignmentRecord({ status: "pending", start_date: TOMORROW, ...overrides });

/** Pending requests in the queue; the list below it stays empty. */
function stubRequests(requests: AssignmentRecord[], { totalPages = 1 } = {}) {
  fetchPage.mockImplementation((query) =>
    Promise.resolve(
      query.status === "pending" ? numberedPage(requests, { totalPages }) : numberedPage([]),
    ),
  );
}

async function renderQueue() {
  const user = await renderTransport(<AssignmentsSection />);
  const queue = await screen.findByRole("region", { name: QUEUE });
  return { user, queue };
}

async function openApprove() {
  const { user, queue } = await renderQueue();
  await user.click(
    await within(queue).findByRole("button", { name: "Approve Ayesha Khan's request" }),
  );
  const confirm = await screen.findByRole("alertdialog", { name: "Approve Ayesha Khan's ride?" });
  return { user, confirm };
}

async function openReject() {
  const { user, queue } = await renderQueue();
  await user.click(
    await within(queue).findByRole("button", { name: "Reject Ayesha Khan's request" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Reject Ayesha Khan's request" });
  return { user, dialog };
}

describe("the approval queue", () => {
  beforeEach(() => {
    stubTransport(URL, ...APPROVER_KEYS);
    stubRides({ requireApproval: true });
  });

  it("says when nothing is waiting while the school approves rides", async () => {
    const { queue } = await renderQueue();

    expect(await within(queue).findByText("No requests are waiting.")).toBeInTheDocument();
  });

  it("is hidden when approval is off and nothing is left to decide", async () => {
    stubRides({ requireApproval: false });
    await renderTransport(<AssignmentsSection />);
    await screen.findByText("Ayesha Khan");

    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledWith(expect.objectContaining({ status: "pending" }));
    });
    expect(screen.queryByRole("region", { name: QUEUE })).not.toBeInTheDocument();
  });

  it("still shows what is left to decide after approval is switched off", async () => {
    stubRides({ requireApproval: false });
    stubRequests([request()]);
    const { queue } = await renderQueue();

    expect(await within(queue).findByText("Ayesha Khan")).toBeInTheDocument();
  });

  it("shows waiting requests to an approver who cannot read the setting", async () => {
    stubTransport(URL, "transport.assignment.view", "transport.assignment.approve");
    stubRequests([request()]);
    const { queue } = await renderQueue();

    expect(await within(queue).findByText("Ayesha Khan")).toBeInTheDocument();
    expect(Services.transportSettings.fetchTransportSettings).not.toHaveBeenCalled();
  });

  it("is not read by someone who may not decide", async () => {
    stubTransport(URL, ...MANAGER_KEYS);
    stubRides({ requireApproval: true });
    await renderTransport(<AssignmentsSection />);
    await screen.findByText("Ayesha Khan");

    expect(screen.queryByRole("region", { name: QUEUE })).not.toBeInTheDocument();
    expect(fetchPage).not.toHaveBeenCalledWith(expect.objectContaining({ status: "pending" }));
  });

  it("reads the requests again after a failure", async () => {
    fetchPage.mockImplementation((query) =>
      query.status === "pending"
        ? Promise.reject(new Error("down"))
        : Promise.resolve(numberedPage([])),
    );
    const user = await renderTransport(<AssignmentsSection />);
    expect(await screen.findByText("The requests couldn't be loaded.")).toBeInTheDocument();

    stubRequests([request()]);
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
  });

  it("offers no decision on the viewer's own request, and says why", async () => {
    stubRequests([request({ created_by: ME }), request({ id: "a2", student_name: "Bilal Khan" })]);
    const { queue } = await renderQueue();
    await within(queue).findByText("Ayesha Khan");

    expect(
      within(queue)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Approve Bilal Khan's request", "Reject Bilal Khan's request"]);
    expect(
      within(queue).getByText("You made this request, so someone else must decide it."),
    ).toBeInTheDocument();
  });

  it("reads more requests, oldest first", async () => {
    stubRequests([request()], { totalPages: 2 });
    const { user, queue } = await renderQueue();
    await within(queue).findByText("Ayesha Khan");

    await user.click(within(queue).getByRole("button", { name: "Show more" }));

    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledWith({
        status: "pending",
        ordering: "created_at",
        page: 1,
        pageSize: 50,
      });
    });
  });
});

describe("deciding a request", () => {
  beforeEach(() => {
    stubTransport(URL, ...APPROVER_KEYS);
    stubRides({ requireApproval: true });
    stubRequests([request()]);
  });

  it("approves after a confirm that names the first day", async () => {
    approve.mockResolvedValue(assignmentRecord());
    const { user, confirm } = await openApprove();
    expect(
      within(confirm).getByText(`Ayesha Khan rides on Gulberg from ${formatDate(TOMORROW, "en")}.`),
    ).toBeInTheDocument();
    expect(within(confirm).queryByText(/has passed/)).not.toBeInTheDocument();

    await expectRidersReread(() =>
      user.click(within(confirm).getByRole("button", { name: "Approve" })),
    );

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Ayesha Khan's ride is approved.");
    });
    expect(approve).toHaveBeenCalledWith(ASSIGNMENT_ID);
  });

  it("says a late approval starts the ride today, and what ends", async () => {
    stubRequests([request({ start_date: addIsoDays(TODAY, -3), replaces_id: "a0" })]);
    const { confirm } = await openApprove();

    expect(
      within(confirm).getByText(/has passed\. Ayesha Khan rides on Gulberg from today/),
    ).toBeInTheDocument();
    expect(
      within(confirm).getByText("Their current ride ends the day before."),
    ).toBeInTheDocument();
  });

  it.each([
    ["a route switched off since", refusal("route_id", "This route is switched off.")],
    ["a request already decided", conflict("This request has already been decided.")],
  ])("keeps the confirm open and explains %s", async (_case, error) => {
    approve.mockRejectedValue(error);
    const { user, confirm } = await openApprove();

    await expectRidersReread(() =>
      user.click(within(confirm).getByRole("button", { name: "Approve" })),
    );

    expect(await within(confirm).findByText(error.message)).toBeInTheDocument();
  });

  it("keeps the refusal on screen when approval is off and the queue is now empty", async () => {
    const message = "This request has already been decided.";
    stubRides({ requireApproval: false });
    stubRequests([request()]);
    approve.mockImplementation(() => {
      stubRequests([]);
      return Promise.reject(conflict(message));
    });
    const { user, confirm } = await openApprove();

    await user.click(within(confirm).getByRole("button", { name: "Approve" }));

    expect(await screen.findByText("No requests are waiting.")).toBeInTheDocument();
    expect(within(confirm).getByText(message)).toBeInTheDocument();

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByText("No requests are waiting.")).not.toBeInTheDocument();
    });
  });

  it("rejects with the reason given", async () => {
    reject.mockResolvedValue(request({ status: "rejected" }));
    const { user, dialog } = await openReject();
    await user.type(within(dialog).getByLabelText("Reason (optional)"), "No seat this term");

    await expectRidersReread(() =>
      user.click(within(dialog).getByRole("button", { name: "Reject" })),
    );

    expect(reject).toHaveBeenCalledWith(ASSIGNMENT_ID, "No seat this term");
    expect(toast.success).toHaveBeenCalledWith("Ayesha Khan's request is rejected.");
  });

  it("explains a request someone else decided first, and reads the queue again", async () => {
    const message = "This request has already been decided.";
    reject.mockRejectedValue(conflict(message));
    const { user, dialog } = await openReject();

    await expectRidersReread(() =>
      user.click(within(dialog).getByRole("button", { name: "Reject" })),
    );

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });
});
