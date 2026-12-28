import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import { Services, type BulkAssignResult } from "@/services";
import { lastArg, mocked } from "@/test-fixtures/list-screen";
import {
  copyRiderCheck,
  copyRidersPreview,
  ROUTE_ID,
  routeRecord,
  SESSION_ID,
} from "@/test-fixtures/transport";

import {
  CLOSED_SESSION_ID,
  heldReply,
  MANAGER_KEYS,
  pickIn,
  stubRides,
} from "../../__tests__/rides-test-support";
import {
  forbidden,
  refusal,
  renderTransport,
  SHARED_RECORD_REFUSAL,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { CopyRidersButton } from "../copy-riders-button";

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

const OPEN = "Copy riders to next session";
const NEXT_SESSION_ID = "12121212-0000-4000-8000-000000000003";
const LATER_SESSION_ID = "12121212-0000-4000-8000-000000000004";
const FIRST_DAY = "2027-04-01";
const fetchPreview = mocked(Services.transportAssignments.fetchCopyRidersPreview);
const copyRiders = mocked(Services.transportAssignments.copyRiders);
const fetchSessions = mocked(Services.schoolOrganization.fetchAcademicSessions);

const ayesha = copyRiderCheck({ student_id: "s1" });
const bilal = copyRiderCheck({
  student_id: "s2",
  student_name: "Bilal Khan",
  admission_number: "ADM-1043",
});
const outcome = (overrides: Partial<BulkAssignResult>): BulkAssignResult => ({
  student_id: "s1",
  outcome: "assigned",
  code: null,
  message: null,
  assignment_id: null,
  ...overrides,
});

async function openCopy() {
  const user = await renderTransport(<CopyRidersButton route={routeRecord()} />);
  await user.click(screen.getByRole("button", { name: OPEN }));
  const dialog = await screen.findByRole("dialog", { name: "Copy Gulberg's riders" });
  return { user, dialog };
}

/** Opens the dialog and waits for the riders. */
async function openOnRiders() {
  const opened = await openCopy();
  await within(opened.dialog).findByRole("list", { name: "Riders on the session's last day" });
  return opened;
}

const submitButton = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: /^Copy (\d+ )?riders?$/ });

describe("copying a route's riders to the next session", () => {
  beforeEach(() => {
    stubTransport(`/transport/routes/${ROUTE_ID}`, ...MANAGER_KEYS);
    stubRides();
    fetchPreview.mockResolvedValue(copyRidersPreview({ riders: [ayesha, bilal] }));
  });

  it("copies the riders left ticked, once, from the server's first day", async () => {
    const reply = heldReply([outcome({})]);
    copyRiders.mockReturnValue(reply.pending);
    const { user, dialog } = await openOnRiders();
    expect(fetchPreview).toHaveBeenCalledWith({
      route_id: ROUTE_ID,
      source_session_id: CLOSED_SESSION_ID,
      academic_session_id: SESSION_ID,
      start_date: undefined,
    });
    expect(within(dialog).getByLabelText("First day")).toHaveValue(FIRST_DAY);
    expect(submitButton(dialog)).toHaveAccessibleName("Copy 2 riders");

    await user.click(within(dialog).getByRole("checkbox", { name: "Bilal Khan ADM-1043" }));
    await user.dblClick(submitButton(dialog));
    reply.finish();

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(within(results).getByRole("listitem")).toHaveTextContent(/Ayesha Khan.*Assigned/);
    expect(copyRiders).toHaveBeenCalledTimes(1);
    expect(copyRiders).toHaveBeenCalledWith({
      route_id: ROUTE_ID,
      source_session_id: CLOSED_SESSION_ID,
      academic_session_id: SESSION_ID,
      start_date: FIRST_DAY,
      student_ids: ["s1"],
    });
  });

  it("says why a rider cannot be copied, and gives them no checkbox", async () => {
    fetchPreview.mockResolvedValue(
      copyRidersPreview({
        riders: [
          ayesha,
          copyRiderCheck({ student_id: "s2", check: "refused", code: "not_enrolled" }),
          copyRiderCheck({ student_id: "s3", check: "refused", code: "stop_removed" }),
          copyRiderCheck({ student_id: "s4", check: "already_assigned" }),
        ],
        unreachable_riders: 2,
      }),
    );
    const { dialog } = await openOnRiders();

    const [ready, notPromoted, stranded, done] = within(dialog).getAllByRole("listitem");
    expect(ready).toHaveTextContent("Pickup: Main Market. Drop: Liberty.");
    expect(notPromoted).toHaveTextContent(
      /If the student is staying, promote them first\..*Can't be copied/,
    );
    expect(stranded).toHaveTextContent(/stop is no longer on the route\./);
    expect(done).toHaveTextContent("Already has a ride");
    // "Select all" and the one rider.
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    expect(submitButton(dialog)).toHaveAccessibleName("Copy 1 rider");
    expect(within(dialog).getByText(/^2 more riders aren't listed/)).toBeInTheDocument();
  });

  it("warns when more are ticked than there are seats", async () => {
    fetchPreview.mockResolvedValue(copyRidersPreview({ seats_left: 1, riders: [ayesha, bilal] }));
    const { user, dialog } = await openOnRiders();
    expect(
      within(dialog).getByText(/^You've chosen more riders than there are free seats \(1\)/),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("checkbox", { name: /Bilal Khan/ }));

    expect(within(dialog).getByText(/^1 seat is free in the new session/)).toBeInTheDocument();
  });

  it("cannot be sent with nobody ticked", async () => {
    const { user, dialog } = await openOnRiders();

    await user.click(within(dialog).getByRole("checkbox", { name: "Select all" }));

    expect(submitButton(dialog)).toBeDisabled();
  });

  it("checks again from a day the viewer picks", async () => {
    const { dialog } = await openOnRiders();

    fireEvent.change(within(dialog).getByLabelText("First day"), {
      target: { value: "2027-04-12" },
    });

    await waitFor(() => {
      expect(lastArg(fetchPreview)).toMatchObject({ start_date: "2027-04-12" });
    });
    expect(within(dialog).getByLabelText("First day")).toHaveValue("2027-04-12");
  });

  it("leaves the day empty when the viewer clears it", async () => {
    const { user, dialog } = await openOnRiders();
    const firstDay = within(dialog).getByLabelText("First day");

    fireEvent.change(firstDay, { target: { value: "2027-05-15" } });
    await waitFor(() => {
      expect(lastArg(fetchPreview)).toMatchObject({ start_date: "2027-05-15" });
    });
    fireEvent.change(firstDay, { target: { value: "" } });
    await user.click(submitButton(dialog));

    await waitFor(() => {
      expect(firstDay).toHaveAccessibleDescription("Enter a valid date.");
    });
    expect(firstDay).toHaveValue("");
    expect(copyRiders).not.toHaveBeenCalled();
  });

  it("takes the server's day again once another session is chosen", async () => {
    const sessions = await fetchSessions();
    fetchSessions.mockResolvedValue([
      ...sessions,
      {
        id: NEXT_SESSION_ID,
        name: "2027-28",
        status: "planned",
        is_current: false,
        end_date: "2099-03-31",
      },
      {
        id: LATER_SESSION_ID,
        name: "2028-29",
        status: "planned",
        is_current: false,
        end_date: "2100-03-31",
      },
    ]);
    const { user, dialog } = await openOnRiders();
    const firstDay = within(dialog).getByLabelText("First day");
    fireEvent.change(firstDay, { target: { value: "2027-05-15" } });

    await pickIn(user, dialog, "To session", "2028-29");

    await waitFor(() => {
      expect(lastArg(fetchPreview)).toMatchObject({
        academic_session_id: LATER_SESSION_ID,
        start_date: undefined,
      });
    });
    await waitFor(() => {
      expect(firstDay).toHaveValue(FIRST_DAY);
    });
  });

  it("says days already ridden are not charged when the first day is after the session's", async () => {
    fetchPreview.mockResolvedValue(
      copyRidersPreview({ start_date: "2027-05-15", session_start_date: FIRST_DAY }),
    );
    const { dialog } = await openOnRiders();
    const firstDay = within(dialog).getByLabelText("First day");
    expect(firstDay).toHaveAccessibleDescription(
      "Rides are charged from this day. If the students have been riding already, choose an earlier day.",
    );

    fireEvent.change(firstDay, { target: { value: FIRST_DAY } });

    await waitFor(() => {
      expect(firstDay).not.toHaveAccessibleDescription();
    });
  });

  it("copies from the current session once there is a next one, and only forward", async () => {
    const sessions = await fetchSessions();
    fetchSessions.mockResolvedValue([
      ...sessions,
      {
        id: NEXT_SESSION_ID,
        name: "2027-28",
        status: "planned",
        is_current: false,
        end_date: "2099-03-31",
      },
    ]);
    const { user, dialog } = await openOnRiders();
    expect(lastArg(fetchPreview)).toMatchObject({
      source_session_id: SESSION_ID,
      academic_session_id: NEXT_SESSION_ID,
    });

    await user.click(within(dialog).getByRole("combobox", { name: "To session" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["2027-28"]);
    await user.click(screen.getByRole("option", { name: "2027-28" }));
    await pickIn(user, dialog, "From session", "2027-28");

    expect(
      await within(dialog).findByText("Choose both sessions to see the riders."),
    ).toBeInTheDocument();
    expect(submitButton(dialog)).toBeDisabled();
  });

  it.each([
    [
      "a day outside the session",
      refusal("start_date", "Not in the session."),
      "Not in the session.",
    ],
    ["a route shared by all campuses", forbidden(SHARED_RECORD_REFUSAL), SHARED_RECORD_REFUSAL],
    ["an outage", new Error("down"), "The riders couldn't be checked."],
  ])("explains a check refused for %s", async (_case, error, message) => {
    fetchPreview.mockRejectedValue(error);
    const { dialog } = await openCopy();

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(submitButton(dialog)).toBeDisabled();
  });

  it("keeps the form when the copy is refused, under the field it names", async () => {
    copyRiders.mockRejectedValue(refusal("start_date", "Not in the session."));
    const { user, dialog } = await openOnRiders();

    await user.click(submitButton(dialog));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("First day")).toHaveAccessibleDescription(
        "Not in the session.",
      );
    });
  });

  it("says when nobody rode on the last day", async () => {
    fetchPreview.mockResolvedValue(copyRidersPreview({ riders: [] }));
    const { dialog } = await openCopy();

    expect(await within(dialog).findByText(/^Nobody rode this route/)).toBeInTheDocument();
  });

  it("is not offered on a route that is switched off", async () => {
    await renderTransport(<CopyRidersButton route={routeRecord({ status: "inactive" })} />);

    expect(screen.queryByRole("button", { name: OPEN })).not.toBeInTheDocument();
  });

  it("is not offered to someone who may not assign", async () => {
    stubTransport("/transport/routes", "transport.route.view", "transport.route.update");
    await renderTransport(<CopyRidersButton route={routeRecord()} />);

    expect(screen.queryByRole("button", { name: OPEN })).not.toBeInTheDocument();
  });
});
