import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { addIsoDays } from "@/services/shared/transport";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { ASSIGNMENT_ID, assignmentRecord, ROUTE_ID, SESSION_ID } from "@/test-fixtures/transport";

import {
  APPROVER_KEYS,
  CLOSED_SESSION_ID,
  heldReply,
  MANAGER_KEYS,
  stubRides,
} from "../../__tests__/rides-test-support";
import {
  conflict,
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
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
const fetchPage = mocked(Services.transportAssignments.fetchAssignmentPage);
const endAssignment = mocked(Services.transportAssignments.endAssignment);
const deleteAssignment = mocked(Services.transportAssignments.deleteAssignment);

const renderRiders = () => renderTransport(<AssignmentsSection />);

describe("the riders list", () => {
  beforeEach(() => {
    stubTransport(URL, ...MANAGER_KEYS);
    stubRides();
  });

  it("is busy, and not empty, while the riders load", async () => {
    fetchPage.mockReturnValue(new Promise(() => undefined));
    await renderRiders();

    expect(screen.getByRole("table", { name: "Riders" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Nobody rides today")).not.toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The riders couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s", async (_case, error, message) => {
    fetchPage.mockRejectedValue(error);
    await renderRiders();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("asks who rides today, not who is active, and then for the status picked", async () => {
    const user = await renderRiders();
    await screen.findByText("Ayesha Khan");
    // `status=active` would hide a rider whose last day is still to come.
    expect(lastArg(fetchPage)).toMatchObject({ ridingOn: TODAY, status: undefined });

    await pick(user, "Show", "Waiting for approval");
    await waitFor(() => {
      expect(lastArg(fetchPage)).toMatchObject({ ridingOn: undefined, status: "pending" });
    });
    expect(urlParam("status")).toBe("pending");

    await pick(user, "Show", "All rides and requests");
    await waitFor(() => {
      expect(lastArg(fetchPage)).toMatchObject({ ridingOn: undefined, status: undefined });
    });
  });

  // A filter left out of the query key would show the previous filter's rows (L149).
  it.each([
    ["Route", "Gulberg", "route", { routeId: ROUTE_ID }],
    ["Academic session", "2026-27", "session", { academicSessionId: SESSION_ID }],
  ])("reads the riders again for the %s filter", async (label, option, param, sent) => {
    const user = await renderRiders();
    await screen.findByText("Ayesha Khan");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
    expect(urlParam(param)).toBeTruthy();
  });

  it("shows each ride's stops, dates and where it stands", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        assignmentRecord({ drop_stop_name: "Liberty", drop_time: null }),
        assignmentRecord({
          id: "a2",
          student_name: "Bilal Khan",
          status: "ended",
          end_date: addIsoDays(TODAY, 3),
        }),
        assignmentRecord({
          id: "a3",
          student_name: "Sara Ali",
          status: "pending",
          replaces_id: "a1",
        }),
      ]),
    );
    await renderRiders();
    await screen.findByText("Ayesha Khan");

    const ayesha = rowOf("Ayesha Khan");
    expect(ayesha.getByText("ADM-1042")).toBeInTheDocument();
    expect(ayesha.getByText("Main Market, 07:30")).toBeInTheDocument();
    expect(ayesha.getByText("Liberty")).toBeInTheDocument();
    expect(ayesha.getByText("From April 1st, 2026")).toBeInTheDocument();
    expect(ayesha.getByText("Riding")).toBeInTheDocument();
    expect(rowOf("Bilal Khan").getByText("Ending")).toBeInTheDocument();
    expect(rowOf("Sara Ali").getByText("Waiting for approval")).toBeInTheDocument();
    expect(rowOf("Sara Ali").getByText("Replaces the current ride")).toBeInTheDocument();
  });

  it("offers only the changes a ride can take", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        assignmentRecord(),
        assignmentRecord({
          id: "a2",
          student_name: "Bilal Khan",
          status: "ended",
          end_date: addIsoDays(TODAY, 3),
        }),
        assignmentRecord({ id: "a3", student_name: "Sara Ali", status: "pending" }),
        assignmentRecord({
          id: "a4",
          student_name: "Omar Aziz",
          academic_session_id: CLOSED_SESSION_ID,
        }),
      ]),
    );
    await renderRiders();
    await screen.findByText("Ayesha Khan");
    await waitFor(() => {
      expect(rowOf("Omar Aziz").queryByRole("button")).not.toBeInTheDocument();
    });

    const actions = (name: string) =>
      rowOf(name)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
    expect(actions("Ayesha Khan")).toEqual([
      "Change Ayesha Khan's route",
      "End Ayesha Khan's ride",
      "Delete Ayesha Khan's ride",
    ]);
    expect(actions("Bilal Khan")).toEqual(["End Bilal Khan's ride", "Delete Bilal Khan's ride"]);
    expect(actions("Sara Ali")).toEqual(["Change Sara Ali's route", "Delete Sara Ali's ride"]);
  });

  it("gives a crew member no write control, and says whose riders these are", async () => {
    stubTransport(URL, "transport.assignment.view", "transport.route.view");
    stubRides();
    fetchPage.mockResolvedValue(numberedPage([]));
    await renderRiders();

    expect(
      await screen.findByText("You see the riders of the routes you drive or attend."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bulk assign" })).not.toBeInTheDocument();
  });

  it("asks for nothing an approver without the route key would be refused", async () => {
    stubTransport(URL, ...APPROVER_KEYS);
    stubRides();
    await renderRiders();
    await screen.findByText("Ayesha Khan");

    expect(Services.transportRoutes.fetchActiveRoutes).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox", { name: "Route" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Gulberg" })).not.toBeInTheDocument();
    expect(rowOf("Ayesha Khan").queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("ending a ride", () => {
  beforeEach(() => {
    stubTransport(URL, ...MANAGER_KEYS);
    stubRides();
  });

  async function openEnd() {
    const user = await renderRiders();
    await user.click(await screen.findByRole("button", { name: "End Ayesha Khan's ride" }));
    const dialog = await screen.findByRole("dialog", { name: "End Ayesha Khan's ride" });
    return { user, dialog };
  }

  it("warns that no credit is automatic, and sends the last day once", async () => {
    const reply = heldReply(assignmentRecord({ status: "ended", end_date: TODAY }));
    endAssignment.mockReturnValue(reply.pending);
    const { user, dialog } = await openEnd();
    expect(within(dialog).getByText(/already invoiced aren't credited/)).toBeInTheDocument();

    await user.dblClick(within(dialog).getByRole("button", { name: "End ride" }));
    reply.finish();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Ayesha Khan's last day/));
    });
    expect(endAssignment).toHaveBeenCalledTimes(1);
    expect(endAssignment).toHaveBeenCalledWith(ASSIGNMENT_ID, TODAY);
  });

  it.each([
    [
      "a last day the server refuses, under the field",
      refusal("end_date", "The last day cannot be after the academic session ends."),
      "The last day cannot be after the academic session ends.",
    ],
    [
      "a ride someone else ended",
      conflict("Only an active ride can be ended. An ended one can only be cut shorter."),
      "Only an active ride can be ended. An ended one can only be cut shorter.",
    ],
  ])("explains %s", async (_case, error, message) => {
    endAssignment.mockRejectedValue(error);
    const { user, dialog } = await openEnd();

    await user.click(within(dialog).getByRole("button", { name: "End ride" }));

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });

  it("needs a last day", async () => {
    const { user, dialog } = await openEnd();
    await user.clear(within(dialog).getByLabelText("Last day"));

    await user.click(within(dialog).getByRole("button", { name: "End ride" }));

    expect(await within(dialog).findByText("Enter a valid date.")).toBeInTheDocument();
    expect(endAssignment).not.toHaveBeenCalled();
  });
});

describe("deleting a ride", () => {
  it("says it is for a mistake, and deletes only after the confirm", async () => {
    stubTransport(URL, ...MANAGER_KEYS);
    stubRides();
    deleteAssignment.mockResolvedValue(undefined);
    const user = await renderRiders();
    await user.click(await screen.findByRole("button", { name: "Delete Ayesha Khan's ride" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Ayesha Khan's ride?" });

    expect(within(confirm).getByText(/Only delete a ride entered by mistake/)).toBeInTheDocument();
    expect(deleteAssignment).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteAssignment).toHaveBeenCalledWith(ASSIGNMENT_ID);
    });
  });
});
