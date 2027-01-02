import { screen, waitFor, within } from "@testing-library/react";

import { todayIsoDate } from "@/lib/helpers";
import { Services, type BulkAssignRefusal, type BulkAssignResult } from "@/services";
import { studentRecord } from "@/test-fixtures/communication";
import { lastArg, mocked, numberedPage } from "@/test-fixtures/list-screen";
import { ROUTE_ID, routeStop, SESSION_ID } from "@/test-fixtures/transport";

import {
  expectRidersReread,
  heldReply,
  MANAGER_KEYS,
  pickIn,
  stubRides,
} from "../../__tests__/rides-test-support";
import { refusal, renderTransport, stubTransport } from "../../__tests__/transport-test-support";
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

const TITLE = "Assign many students";
const CLASS_ID = "class-1";
const SECTION_ID = "section-1";
const bulkAssign = mocked(Services.transportAssignments.bulkAssignTransport);
const fetchStudents = mocked(Services.students.fetchStudentsPage);

const fetchSessions = mocked(Services.schoolOrganization.fetchAcademicSessions);

const outcome = (overrides: Partial<BulkAssignResult>): BulkAssignResult => ({
  student_id: "s1",
  outcome: "assigned",
  code: null,
  message: null,
  assignment_id: null,
  ...overrides,
});

function stub(options?: Parameters<typeof stubRides>[0], keys = [...MANAGER_KEYS]) {
  stubTransport("/transport/assignments", ...keys);
  stubRides(options);
  mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([
    { id: CLASS_ID, name: "Grade 5" },
    { id: "class-2", name: "Grade 6" },
  ] as Awaited<ReturnType<typeof Services.schoolOrganization.fetchClasses>>);
  mocked(Services.schoolOrganization.fetchSections).mockResolvedValue([
    { id: SECTION_ID, name: "Blue", campus_id: "c1" },
  ]);
  fetchStudents.mockResolvedValue(
    numberedPage([
      studentRecord({ id: "s1" }),
      studentRecord({ id: "s2", first_name: "Bilal", admission_number: "ADM-1043" }),
    ]),
  );
}

async function openBulk() {
  const user = await renderTransport(<AssignmentsSection />);
  await user.click(screen.getByRole("button", { name: "Bulk assign" }));
  const dialog = await screen.findByRole("dialog", { name: TITLE });
  return { user, dialog };
}

/** Opens the dialog on Grade 5's two students. */
async function openOnClass() {
  const opened = await openBulk();
  await waitFor(() => {
    expect(
      within(opened.dialog).getByRole("combobox", { name: "Academic session" }),
    ).toHaveTextContent("2026-27");
  });
  await pickIn(opened.user, opened.dialog, "Class", "Grade 5");
  return opened;
}

async function chooseRide({ user, dialog }: Awaited<ReturnType<typeof openBulk>>) {
  await pickIn(user, dialog, "Route", "Gulberg (28 seats left)");
  await waitFor(() => {
    expect(within(dialog).getByRole("combobox", { name: "Pickup stop" })).toBeEnabled();
  });
  await pickIn(user, dialog, "Pickup stop", "Main Market");
}

/** Selects everyone and fills the ride. */
async function fillAll() {
  const opened = await openOnClass();
  await opened.user.click(
    await within(opened.dialog).findByRole("checkbox", { name: "Select all" }),
  );
  await chooseRide(opened);
  return opened;
}

async function submitAll() {
  const { user, dialog } = await fillAll();
  await user.click(within(dialog).getByRole("button", { name: "Assign students" }));
}

describe("bulk assignment", () => {
  beforeEach(() => {
    stub();
  });

  it("offers the active students of the class and section in that session", async () => {
    const { user, dialog } = await openBulk();
    expect(within(dialog).getByText("Choose a class to see its students.")).toBeInTheDocument();
    expect(fetchStudents).not.toHaveBeenCalled();

    await pickIn(user, dialog, "Class", "Grade 5");
    await within(dialog).findByRole("checkbox", { name: "Ayesha Khan ADM-1042" });
    expect(lastArg(fetchStudents)).toMatchObject({
      status: "active",
      pageSize: 100,
      academicSessionId: SESSION_ID,
      classId: CLASS_ID,
      sectionId: undefined,
    });

    await pickIn(user, dialog, "Section", "Blue");
    await waitFor(() => {
      expect(lastArg(fetchStudents)).toMatchObject({ sectionId: SECTION_ID });
    });
  });

  it("sends the chosen students once, and forgets a choice from another class", async () => {
    const reply = heldReply([outcome({ student_id: "s2" })]);
    bulkAssign.mockReturnValue(reply.pending);
    const opened = await openOnClass();
    const { user, dialog } = opened;
    await user.click(await within(dialog).findByRole("checkbox", { name: /Ayesha Khan/ }));
    expect(within(dialog).getByText("1 student selected")).toBeInTheDocument();
    await pickIn(user, dialog, "Class", "Grade 6");
    expect(within(dialog).getByText("Nobody selected")).toBeInTheDocument();
    await user.click(await within(dialog).findByRole("checkbox", { name: /Bilal Khan/ }));
    await user.click(within(dialog).getByRole("switch", { name: "Replace current rides" }));
    await chooseRide(opened);

    await expectRidersReread(async () => {
      await user.dblClick(within(dialog).getByRole("button", { name: "Assign students" }));
      reply.finish();
    });

    await waitFor(() => {
      expect(bulkAssign).toHaveBeenCalledWith({
        student_ids: ["s2"],
        route_id: ROUTE_ID,
        pickup_stop_id: routeStop(1, "").id,
        drop_stop_id: null,
        academic_session_id: SESSION_ID,
        start_date: todayIsoDate(),
        replace: true,
      });
    });
    expect(bulkAssign).toHaveBeenCalledTimes(1);
  });

  it("shows what happened to each student", async () => {
    bulkAssign.mockResolvedValue([
      outcome({ student_id: "s1" }),
      outcome({ student_id: "s2", outcome: "refused", code: "route_full", message: "server" }),
    ]);
    await submitAll();

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(within(results).getByText("1 of 2 assigned")).toBeInTheDocument();
    const [first, second] = within(results).getAllByRole("listitem");
    expect(first).toHaveTextContent(/Ayesha Khan.*Assigned/);
    expect(second).toHaveTextContent(
      /Bilal Khan.*Every seat on the route is taken\..*Not assigned/,
    );
  });

  it.each<[BulkAssignRefusal, string]>([
    ["student_not_active", "The student's record isn't active."],
    ["not_enrolled", "The student isn't enrolled in this session."],
    ["other_campus", "The route serves another campus."],
    ["already_riding", "Already has a ride or a request this session."],
    [
      "current_ride_out_of_reach",
      "The current ride is on a route you can't change. Ask for it to be ended.",
    ],
    ["replaced_too_early", "The new ride must start after the current one did."],
    ["overlaps", "The new ride must start after the previous one ends."],
    ["route_full", "Every seat on the route is taken."],
    ["stop_removed", "The student's stop is no longer on the route. Assign them to another stop."],
  ])("gives the reason for %s in the viewer's language", async (code, reason) => {
    bulkAssign.mockResolvedValue([outcome({ outcome: "refused", code, message: "server" })]);
    await submitAll();

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(within(results).getByText(reason)).toBeInTheDocument();
  });

  it("explains a student who is gone, and a code it does not know yet", async () => {
    bulkAssign.mockResolvedValue([
      outcome({ outcome: "not_found" }),
      outcome({
        student_id: "s2",
        outcome: "refused",
        code: "brand_new" as BulkAssignRefusal,
        message: "The server's own reason.",
      }),
    ]);
    await submitAll();

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(within(results).getByText(/^This student no longer exists/)).toBeInTheDocument();
    expect(within(results).getByText("The server's own reason.")).toBeInTheDocument();
  });

  it("says the rides are requests while the school approves them", async () => {
    stub({ requireApproval: true });
    bulkAssign.mockResolvedValue([outcome({})]);
    await submitAll();

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(within(results).getByText(/^These are requests/)).toBeInTheDocument();
  });

  it.each([
    [
      "ends the day before when rides need no approval",
      false,
      "Current rides end the day before the new ones start. Any request still waiting for approval is rejected.",
    ],
    [
      "continues while rides are approved",
      true,
      "A current ride continues until its replacement is approved. Any request still waiting for approval is rejected.",
    ],
  ])("says a replaced ride %s", async (_case, requireApproval, description) => {
    stub({ requireApproval });
    const { dialog } = await openBulk();

    await waitFor(() => {
      expect(
        within(dialog).getByRole("switch", { name: "Replace current rides" }),
      ).toHaveAccessibleDescription(description);
    });
  });

  it("says the rides may be requests when the setting cannot be read", async () => {
    stub(
      undefined,
      MANAGER_KEYS.filter((key) => key !== "transport.settings.view"),
    );
    bulkAssign.mockResolvedValue([outcome({})]);
    const { user, dialog } = await fillAll();
    expect(
      within(dialog).getByText(
        "If your school approves rides, the student rides once someone else approves it.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("switch", { name: "Replace current rides" }),
    ).toHaveAccessibleDescription(/^If your school approves rides, the current ride continues/);

    await user.click(within(dialog).getByRole("button", { name: "Assign students" }));

    const results = await screen.findByRole("dialog", { name: "Results" });
    expect(
      within(results).getByText(/^If your school approves rides, these are requests/),
    ).toBeInTheDocument();
  });

  it("asks for a session when the school has no current one", async () => {
    fetchSessions.mockResolvedValue([
      {
        id: SESSION_ID,
        name: "2027-28",
        status: "planned",
        is_current: false,
        end_date: "2028-03-31",
      },
    ]);
    const { user, dialog } = await openBulk();
    await pickIn(user, dialog, "Class", "Grade 5");

    expect(within(dialog).getByText("Choose a session to see its students.")).toBeInTheDocument();
    expect(within(dialog).queryByText("Loading the students")).not.toBeInTheDocument();
    expect(fetchStudents).not.toHaveBeenCalled();

    await pickIn(user, dialog, "Academic session", "2027-28");
    expect(await within(dialog).findByRole("checkbox", { name: "Select all" })).toBeInTheDocument();
  });

  it("reads the sessions again after a failure", async () => {
    const sessions = await fetchSessions();
    fetchSessions.mockRejectedValue(new Error("down"));
    const { user, dialog } = await openBulk();
    expect(
      await within(dialog).findByText("The academic sessions couldn't be loaded."),
    ).toBeInTheDocument();

    fetchSessions.mockResolvedValue(sessions);
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("combobox", { name: "Academic session" })).toHaveTextContent(
        "2026-27",
      );
    });
  });

  it("keeps the form when the whole run is refused, under the field it names", async () => {
    bulkAssign.mockRejectedValue(refusal("route_id", "This route is switched off."));
    const { user, dialog } = await fillAll();
    await expectRidersReread(() =>
      user.click(within(dialog).getByRole("button", { name: "Assign students" })),
    );

    await waitFor(() => {
      expect(within(dialog).getByRole("combobox", { name: "Route" })).toHaveAccessibleDescription(
        "This route is switched off.",
      );
    });
  });

  it("needs at least one student", async () => {
    const opened = await openOnClass();
    await chooseRide(opened);

    await opened.user.click(within(opened.dialog).getByRole("button", { name: "Assign students" }));

    expect(await within(opened.dialog).findByText("Choose a student.")).toBeInTheDocument();
    expect(bulkAssign).not.toHaveBeenCalled();
  });

  it("says when a class is too large to show whole", async () => {
    fetchStudents.mockResolvedValue(numberedPage([studentRecord({ id: "s1" })], { totalPages: 2 }));
    const { dialog } = await openOnClass();

    expect(await within(dialog).findByText(/^Showing the first 1 of 26\./)).toBeInTheDocument();
  });

  it.each([
    [
      "nobody is enrolled",
      () => fetchStudents.mockResolvedValue(numberedPage([])),
      "No active students are enrolled here.",
    ],
    [
      "the students cannot be loaded",
      () => fetchStudents.mockRejectedValue(new Error("down")),
      "The students couldn't be loaded.",
    ],
  ])("says when %s", async (_case, arrange, message) => {
    arrange();
    const { dialog } = await openOnClass();

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });
});
