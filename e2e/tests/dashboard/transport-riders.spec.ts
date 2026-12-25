import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, ORG_IDS, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildAcademicSession,
  buildRide,
  buildRoute,
  buildRouteStop,
  buildSchoolClass,
  buildSection,
  buildStudent,
  isoDay,
  type MockApi,
  RIDE_MESSAGES,
  type RideRecord,
  schoolOrganizationModule,
  studentsModule,
  transportModule,
  transportRidersModule,
  TransportStore,
} from "@/mocks";

/**
 * Students on transport against a stubbed API: one is assigned after a full route refuses them,
 * a change of route waits for approval, a class is assigned at once, and an approver decides.
 * The stub (`transportRidersModule`) answers as the server does; whether the server agrees is the
 * Django suite's job (`apps/transport/assignments/`).
 */

const MANAGER_PERMISSIONS: PermissionKey[] = [
  "transport.assignment.view",
  "transport.assignment.assign",
  "transport.route.view",
  "transport.route.update",
  "transport.settings.view",
  "students.student.view",
];
/** A school admin decides requests, and holds no route key. */
const APPROVER_PERMISSIONS: PermissionKey[] = [
  "transport.assignment.view",
  "transport.assignment.approve",
  "transport.settings.view",
];

const ASSIGN_PATH = /\/students\/[^/]+:assign-transport$/;
const STUDENTS_PATH = /\/students$/;
const BULK_PATH = /\/student-transport-assignments:bulk-assign$/;
/** The narrowest phone the dashboard supports. */
const PHONE = { width: 360, height: 740 };

const manager = buildUser({
  id: uuid(),
  full_name: "Kamran Shah",
  permissions: MANAGER_PERMISSIONS,
  roles: [buildRole({ slug: "transport_manager", name: "Transport Manager", scope: "all" })],
});
const approver = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: APPROVER_PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

/** Two routes: "Gulberg" with room, and "Johar Town", whose van has one seat. */
function buildFleet() {
  const gulberg = buildRoute({ vehicle_capacity: 40 });
  const johar = buildRoute({
    name: "Johar Town",
    vehicle_capacity: 1,
    default_fee_amount: null,
  });
  const market = buildRouteStop(gulberg, { name: "Main Market", fee_amount: "4200.00" });
  const hospital = buildRouteStop(johar, { name: "Doctors Hospital" });
  return { gulberg, johar, market, hospital };
}

const ayesha = buildStudent({ id: uuid() });
const bilal = buildStudent({
  id: uuid(),
  first_name: "Bilal",
  last_name: "Aziz",
  admission_number: "2026-0002",
});

/** Two students who already ride, in no class a test assigns. */
const sara = buildStudent({
  id: uuid(),
  first_name: "Sara",
  last_name: "Ali",
  admission_number: "2026-0003",
});
const omar = buildStudent({
  id: uuid(),
  first_name: "Omar",
  last_name: "Khan",
  admission_number: "2026-0004",
});

function stubRiders(
  mockApi: MockApi,
  fleet: ReturnType<typeof buildFleet>,
  options: { rides?: RideRecord[]; requireApproval?: boolean; actorId: string },
) {
  const rides = options.rides ?? [];
  const students = [ayesha, bilal];
  const grade = buildSchoolClass({ id: ORG_IDS.grade1 });
  mockApi.use(
    schoolOrganizationModule({
      academicSessions: [
        // Never over, whatever day the suite runs on.
        buildAcademicSession({ id: ORG_IDS.currentSession, end_date: isoDay(90) }),
      ],
      classes: [grade],
      sections: [buildSection({ class_id: grade.id, campus_id: ORG_IDS.mainCampus })],
    }),
    studentsModule({ students }),
  );
  const transport = new TransportStore({
    routes: [fleet.gulberg, fleet.johar],
    stops: [fleet.market, fleet.hospital],
  });
  mockApi.use(
    transportModule(transport),
    transportRidersModule({ transport, students, ...options, rides }),
  );
  return rides;
}

test.describe("a transport manager", () => {
  test.use({ authUser: manager });

  test("assigns a student after a full route refuses them, and sees the seat taken", async ({
    dashboardPage,
    mockApi,
    transportRidersPage,
    transportRoutesPage,
    signedIn: _signedIn,
  }) => {
    const fleet = buildFleet();
    stubRiders(mockApi, fleet, {
      actorId: manager.id,
      rides: [
        buildRide(sara, fleet.gulberg, fleet.market),
        buildRide(omar, fleet.johar, fleet.hospital),
      ],
    });

    // Read first, so the count seen at the end is a cached one refreshed by the assignment.
    await transportRoutesPage.goto();
    await expect(transportRoutesPage.row("Gulberg")).toContainText("1 of 40");
    await dashboardPage.sectionTab("Riders", "Transport").click();
    await expect(transportRidersPage.row("Sara Ali")).toBeVisible();
    await expect(transportRidersPage.row("Ayesha Khan")).toHaveCount(0);
    await transportRidersPage.button("Assign student").click();
    const dialog = transportRidersPage.dialog("Assign student");
    await transportRidersPage.pickStudent("Ayesha Khan");
    await transportRidersPage.pick("Route", "Johar Town (full)", dialog);
    await transportRidersPage.pick("Pickup stop", "Doctors Hospital", dialog);
    await expect(dialog.getByText("Monthly fee: no fee set.")).toBeVisible();
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(transportRidersPage.select("Route", dialog)).toHaveAccessibleDescription(
      RIDE_MESSAGES.route_full,
    );

    await transportRidersPage.pick("Route", "Gulberg (39 seats left)", dialog);
    await transportRidersPage.pick("Pickup stop", "Main Market", dialog);
    await expect(dialog.getByText("Monthly fee: 4,200.00, set by the pickup stop.")).toBeVisible();
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();

    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Gulberg");
    const routesTab = dashboardPage.sectionTab("Routes", "Transport");
    await routesTab.click();
    // Riders' rows name the route too, so wait until that page is gone.
    await expect(routesTab).toHaveAttribute("aria-current", "page");
    await expect(transportRoutesPage.row("Gulberg")).toContainText("2 of 40");
  });

  test("ends a ride today: the student stays on today's list, and no credit is promised", async ({
    mockApi,
    transportRidersPage,
    signedIn: _signedIn,
  }) => {
    const fleet = buildFleet();
    stubRiders(mockApi, fleet, {
      actorId: manager.id,
      rides: [buildRide(ayesha, fleet.gulberg, fleet.market)],
    });

    await transportRidersPage.goto();
    await transportRidersPage.button("End Ayesha Khan's ride").click();
    const dialog = transportRidersPage.dialog("End Ayesha Khan's ride");
    await expect(dialog).toContainText("Days already invoiced aren't credited automatically.");
    await dialog.getByRole("button", { name: "End ride" }).click();

    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Ending");
  });

  test("asks for a change of route while the current ride goes on", async ({
    page,
    mockApi,
    transportRidersPage,
    signedIn: _signedIn,
  }) => {
    const fleet = buildFleet();
    const current = buildRide(ayesha, fleet.gulberg, fleet.market);
    const rides = stubRiders(mockApi, fleet, {
      actorId: manager.id,
      requireApproval: true,
      rides: [current],
    });

    await transportRidersPage.goto();
    await transportRidersPage.button("Change Ayesha Khan's route").click();
    const dialog = transportRidersPage.dialog("Change Ayesha Khan's route");
    await expect(
      dialog.getByText("The current ride continues until the request is approved."),
    ).toBeVisible();
    await transportRidersPage.pick("Route", "Johar Town (1 seat left)", dialog);
    await transportRidersPage.pick("Pickup stop", "Doctors Hospital", dialog);
    await dialog.getByLabel("First day").fill(current.start_date);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText(RIDE_MESSAGES.replaced_too_early)).toBeVisible();

    await dialog.getByLabel("First day").fill(isoDay());
    const request = page.waitForRequest((r) => isApiCall(r, "POST", ASSIGN_PATH));
    await dialog.getByRole("button", { name: "Save" }).click();

    expect((await request).postDataJSON()).toMatchObject({
      route_id: fleet.johar.id,
      replace: true,
    });
    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Gulberg");
    await transportRidersPage.pick("Show", "Waiting for approval");
    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Johar Town");
    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Replaces the current ride");

    // Asked again: the first request is rejected, and the ride still goes on.
    await transportRidersPage.button("Change Ayesha Khan's route").click();
    await expect(
      dialog.getByText("This replaces the earlier request, which is rejected."),
    ).toBeVisible();
    await expect(
      dialog.getByText("The current ride continues until the request is approved."),
    ).toBeVisible();
    await transportRidersPage.pick("Route", "Gulberg (39 seats left)", dialog);
    await transportRidersPage.pick("Pickup stop", "Main Market", dialog);
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Gulberg");
    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Replaces the current ride");
    expect(rides.map((ride) => ride.status)).toEqual(["active", "rejected", "pending"]);
  });

  test("assigns a class at once, with a result for each student", async ({
    page,
    mockApi,
    transportRidersPage,
    signedIn: _signedIn,
  }) => {
    const fleet = buildFleet();
    stubRiders(mockApi, fleet, {
      actorId: manager.id,
      rides: [buildRide(ayesha, fleet.gulberg, fleet.market)],
    });

    await transportRidersPage.goto();
    await transportRidersPage.button("Bulk assign").click();
    const dialog = transportRidersPage.dialog("Assign many students");
    const listed = page.waitForRequest(
      (r) => isApiCall(r, "GET", STUDENTS_PATH) && new URL(r.url()).searchParams.has("class_id"),
    );
    await transportRidersPage.pick("Class", "Grade 1", dialog);
    const asked = new URL((await listed).url()).searchParams;
    expect(asked.get("class_id")).toBe(ORG_IDS.grade1);
    expect(asked.get("academic_session_id")).toBe(ORG_IDS.currentSession);
    await dialog.getByRole("checkbox", { name: "Select all" }).click();
    await expect(dialog.getByText("2 students selected")).toBeVisible();
    await transportRidersPage.pick("Route", "Gulberg (39 seats left)", dialog);
    await transportRidersPage.pick("Pickup stop", "Main Market", dialog);
    const request = page.waitForRequest((r) => isApiCall(r, "POST", BULK_PATH));
    await dialog.getByRole("button", { name: "Assign students" }).click();

    const sent = (await request).postDataJSON() as { student_ids: string[]; replace: boolean };
    expect([...sent.student_ids].sort()).toEqual([ayesha.id, bilal.id].sort());
    expect(sent.replace).toBe(false);
    const results = transportRidersPage.dialog("Results");
    await expect(results.getByText("1 of 2 assigned")).toBeVisible();
    await expect(results.getByRole("listitem").filter({ hasText: "Ayesha Khan" })).toContainText(
      "Already has a ride or a request this session.",
    );
  });

  test.describe("on a phone", () => {
    test.use({ viewport: PHONE });

    test("fits the list and the assign form at 360 px", async ({
      page,
      mockApi,
      transportRidersPage,
      signedIn: _signedIn,
    }) => {
      const fleet = buildFleet();
      stubRiders(mockApi, fleet, {
        actorId: manager.id,
        rides: [buildRide(ayesha, fleet.gulberg, fleet.market)],
      });

      await transportRidersPage.goto();
      await expect(transportRidersPage.row("Ayesha Khan")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      await transportRidersPage.button("Assign student").click();
      const dialog = transportRidersPage.dialog("Assign student");
      await expect(dialog.getByRole("button", { name: "Assign", exact: true })).toBeInViewport();
      const box = await dialog.boundingBox();
      expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(PHONE.width);
    });
  });
});

test.describe("an approver", () => {
  test.use({ authUser: approver });

  test("approves a late request from today, and cannot decide their own", async ({
    mockApi,
    transportRidersPage,
    signedIn: _signedIn,
  }) => {
    const fleet = buildFleet();
    const pending = { status: "pending", activated_at: null } as const;
    const rides = stubRiders(mockApi, fleet, {
      actorId: approver.id,
      requireApproval: true,
      rides: [
        buildRide(ayesha, fleet.gulberg, fleet.market, { ...pending, start_date: isoDay(-3) }),
        buildRide(bilal, fleet.gulberg, fleet.market, { ...pending, created_by: approver.id }),
      ],
    });

    await transportRidersPage.goto();
    const queue = transportRidersPage.queue;
    await expect(queue.getByRole("listitem").filter({ hasText: "Bilal Aziz" })).toContainText(
      "You made this request, so someone else must decide it.",
    );
    await expect(transportRidersPage.button("Approve Bilal Aziz's request")).toHaveCount(0);

    await transportRidersPage.button("Approve Ayesha Khan's request").click();
    const confirm = transportRidersPage.confirm("Approve Ayesha Khan's ride?");
    await expect(confirm).toContainText("has passed");
    await confirm.getByRole("button", { name: "Approve", exact: true }).click();

    await expect(transportRidersPage.row("Ayesha Khan")).toContainText("Riding");
    await expect(queue.getByText("Ayesha Khan")).toHaveCount(0);
    expect(rides[0]?.start_date).toBe(isoDay());
    // Without the route key the API would refuse the routes.
    expect(mockApi.countCalls("GET", "/routes")).toBe(0);
  });
});
