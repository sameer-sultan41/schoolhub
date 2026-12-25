import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { studentRecord } from "@/test-fixtures/communication";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import {
  assignmentRecord,
  ROUTE_ID,
  routeStop,
  SESSION_ID,
  STUDENT_ID,
} from "@/test-fixtures/transport";

import {
  expectRidersReread,
  heldReply,
  MANAGER_KEYS,
  OTHER_ROUTE_ID,
  pickIn,
  stubRides,
} from "../../__tests__/rides-test-support";
import {
  conflict,
  forbidden,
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
const GULBERG = "Gulberg (28 seats left)";
const JOHAR_TOWN = "Johar Town (full)";
const WITHOUT_SETTINGS = MANAGER_KEYS.filter((key) => key !== "transport.settings.view");
const ENDS_NOW = "The current ride ends the day before the new one starts.";
const CONTINUES = "The current ride continues until the request is approved.";
const MAY_CONTINUE =
  "If your school approves rides, the current ride continues until the request is approved.";
const REQUEST_REJECTED = "This replaces the earlier request, which is rejected.";
const ANY_REQUEST_REJECTED = "Any request still waiting for approval is rejected.";
const assign = mocked(Services.transportAssignments.assignTransport);

function stub(options?: Parameters<typeof stubRides>[0]) {
  stubTransport(URL, ...MANAGER_KEYS);
  stubRides(options);
  mocked(Services.students.fetchStudentsPage).mockResolvedValue(
    numberedPage([studentRecord({ id: STUDENT_ID })]),
  );
}

async function openAssign() {
  const user = await renderTransport(<AssignmentsSection />);
  await user.click(screen.getByRole("button", { name: "Assign student" }));
  const dialog = await screen.findByRole("dialog", { name: "Assign student" });
  return { user, dialog };
}

async function openChange() {
  const user = await renderTransport(<AssignmentsSection />);
  await user.click(await screen.findByRole("button", { name: "Change Ayesha Khan's route" }));
  const dialog = await screen.findByRole("dialog", { name: "Change Ayesha Khan's route" });
  return { user, dialog };
}

/** Fills the new-ride form with Ayesha on `route`. */
async function fill(
  { user, dialog }: Awaited<ReturnType<typeof openAssign>>,
  route = GULBERG,
  stop = "Main Market",
) {
  await user.click(within(dialog).getByRole("button", { name: "Student Choose a student" }));
  await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
  await pickIn(user, dialog, "Route", route);
  await waitFor(() => {
    expect(within(dialog).getByRole("combobox", { name: "Pickup stop" })).toBeEnabled();
  });
  await pickIn(user, dialog, "Pickup stop", stop);
}

const submit = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Assign" });

describe("assigning a student", () => {
  beforeEach(() => {
    stub();
  });

  it("sends the ride once, from today in the current session, back from the same stop", async () => {
    const reply = heldReply(assignmentRecord());
    assign.mockReturnValue(reply.pending);
    const opened = await openAssign();
    await fill(opened);

    await opened.user.dblClick(submit(opened.dialog));
    reply.finish();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Ayesha Khan is assigned to Gulberg.");
    });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(STUDENT_ID, {
      route_id: ROUTE_ID,
      pickup_stop_id: routeStop(1, "").id,
      drop_stop_id: null,
      academic_session_id: SESSION_ID,
      start_date: TODAY,
      replace: false,
    });
  });

  it.each([
    [
      "the pickup stop's fee",
      GULBERG,
      "Main Market",
      "Monthly fee: 4,200.00, set by the pickup stop.",
    ],
    ["the route's fee", GULBERG, "Liberty", "Monthly fee: 3,500.00, the route's fee."],
    ["that no fee is set", JOHAR_TOWN, "Doctors Hospital", "Monthly fee: no fee set."],
  ])("previews %s", async (_case, route, stop, message) => {
    const opened = await openAssign();

    await fill(opened, route, stop);

    expect(within(opened.dialog).getByText(message)).toBeInTheDocument();
  });

  it("clears the stops when the route changes", async () => {
    const opened = await openAssign();
    await fill(opened);

    await pickIn(opened.user, opened.dialog, "Route", JOHAR_TOWN);

    const stop = within(opened.dialog).getByRole("combobox", { name: "Pickup stop" });
    expect(stop).toHaveTextContent("Pickup stop");
    expect(within(opened.dialog).queryByText(/Monthly fee/)).not.toBeInTheDocument();
  });

  it("names what is missing, and sends nothing", async () => {
    const { user, dialog } = await openAssign();

    await user.click(submit(dialog));

    expect(await within(dialog).findByText("Choose a student.")).toBeInTheDocument();
    expect(within(dialog).getAllByText("This field is required.")).toHaveLength(2);
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows a full route's refusal on the route field", async () => {
    assign.mockRejectedValue(refusal("route_id", "Every seat on this route is taken."));
    const opened = await openAssign();
    await fill(opened, JOHAR_TOWN, "Doctors Hospital");

    await expectRidersReread(() => opened.user.click(submit(opened.dialog)));

    await waitFor(() => {
      expect(
        within(opened.dialog).getByRole("combobox", { name: "Route" }),
      ).toHaveAccessibleDescription("Every seat on this route is taken.");
    });
  });

  it("explains a student who already rides", async () => {
    const message =
      "This student already has a ride or a request for this session. Replace or end it first.";
    assign.mockRejectedValue(conflict(message));
    const opened = await openAssign();
    await fill(opened);

    await opened.user.click(submit(opened.dialog));

    expect(await within(opened.dialog).findByText(message)).toBeInTheDocument();
  });

  it("says the ride waits when the school approves rides", async () => {
    stub({ requireApproval: true });
    assign.mockResolvedValue(assignmentRecord({ status: "pending" }));
    const opened = await openAssign();
    expect(await within(opened.dialog).findByText(/This needs approval/)).toBeInTheDocument();
    await fill(opened);

    await opened.user.click(submit(opened.dialog));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request sent for approval.");
    });
  });

  it("says a ride may need approval when the setting cannot be read", async () => {
    stubTransport(URL, ...WITHOUT_SETTINGS);
    stubRides();
    const { dialog } = await openAssign();

    expect(
      within(dialog).getByText(
        "If your school approves rides, the student rides once someone else approves it.",
      ),
    ).toBeInTheDocument();
  });

  it("says why the routes cannot be chosen", async () => {
    mocked(Services.transportRoutes.fetchActiveRoutes).mockRejectedValue(forbidden());
    const { dialog } = await openAssign();

    expect(await within(dialog).findByText(NO_PERMISSION)).toBeInTheDocument();
  });

  it("says when a route has no stops, and when they cannot be loaded", async () => {
    const stops = mocked(Services.routeStops.fetchRouteStops);
    stops.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("down"));
    const { user, dialog } = await openAssign();

    await pickIn(user, dialog, "Route", GULBERG);
    expect(await within(dialog).findByText("This route has no stops yet.")).toBeInTheDocument();
    await pickIn(user, dialog, "Route", JOHAR_TOWN);

    expect(
      await within(dialog).findByText("The route's stops couldn't be loaded."),
    ).toBeInTheDocument();
  });
});

describe("changing a student's route", () => {
  beforeEach(() => {
    stub();
  });

  it("replaces the current ride", async () => {
    assign.mockResolvedValue(assignmentRecord({ route_name: "Johar Town" }));
    const { user, dialog } = await openChange();
    expect(await within(dialog).findByText(ENDS_NOW)).toBeInTheDocument();
    expect(within(dialog).getByText(ANY_REQUEST_REJECTED)).toBeInTheDocument();
    await pickIn(user, dialog, "Route", JOHAR_TOWN);
    await waitFor(() => {
      expect(within(dialog).getByRole("combobox", { name: "Pickup stop" })).toBeEnabled();
    });
    await pickIn(user, dialog, "Pickup stop", "Doctors Hospital");

    await expectRidersReread(() =>
      user.click(within(dialog).getByRole("button", { name: "Save" })),
    );

    expect(assign).toHaveBeenCalledWith(
      STUDENT_ID,
      expect.objectContaining({
        route_id: OTHER_ROUTE_ID,
        academic_session_id: SESSION_ID,
        replace: true,
      }),
    );
  });

  it("says the current ride continues until the request is approved", async () => {
    stub({ requireApproval: true });
    const { dialog } = await openChange();

    expect(await within(dialog).findByText(CONTINUES)).toBeInTheDocument();
    expect(within(dialog).getByText(ANY_REQUEST_REJECTED)).toBeInTheDocument();
    expect(within(dialog).queryByText(ENDS_NOW)).not.toBeInTheDocument();
  });

  it("does not promise either when the setting cannot be read", async () => {
    stubTransport(URL, ...WITHOUT_SETTINGS);
    stubRides();
    const { dialog } = await openChange();

    expect(within(dialog).getByText(MAY_CONTINUE)).toBeInTheDocument();
    expect(Services.transportSettings.fetchTransportSettings).not.toHaveBeenCalled();
  });

  it("says a waiting request is replaced", async () => {
    mocked(Services.transportAssignments.fetchAssignmentPage).mockResolvedValue(
      numberedPage([assignmentRecord({ status: "pending" })]),
    );
    const { dialog } = await openChange();

    expect(within(dialog).getByText(REQUEST_REJECTED)).toBeInTheDocument();
    // This request replaces no ride, so there is none to speak of.
    expect(within(dialog).queryByText(/current ride/)).not.toBeInTheDocument();
  });

  it.each([
    ["ends when rides need no approval", MANAGER_KEYS, false, ENDS_NOW],
    ["continues while rides are approved", MANAGER_KEYS, true, CONTINUES],
    ["may continue when the setting cannot be read", WITHOUT_SETTINGS, false, MAY_CONTINUE],
  ])(
    "says the ride a waiting request would replace %s",
    async (_case, keys, requireApproval, message) => {
      stubTransport(URL, ...keys);
      stubRides({ requireApproval });
      mocked(Services.transportAssignments.fetchAssignmentPage).mockResolvedValue(
        numberedPage([assignmentRecord({ status: "pending", replaces_id: "a0" })]),
      );
      const { dialog } = await openChange();

      expect(await within(dialog).findByText(message)).toBeInTheDocument();
      expect(within(dialog).getByText(REQUEST_REJECTED)).toBeInTheDocument();
    },
  );

  it("shows a refusal about the fixed session as the form's own message", async () => {
    const message = "This student is not enrolled in the chosen session.";
    assign.mockRejectedValue(refusal("academic_session_id", message));
    const { user, dialog } = await openChange();
    // Nothing to replace until something differs.
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await waitFor(() => {
      expect(within(dialog).getByRole("combobox", { name: "Pickup stop" })).toBeEnabled();
    });
    await pickIn(user, dialog, "Pickup stop", "Liberty");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });
});
