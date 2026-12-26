import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, ORG_IDS, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildDriver,
  buildRoute,
  buildRouteStop,
  buildStaff,
  buildVehicle,
  filesModule,
  jobsModule,
  type MockApi,
  staffModule,
  TRANSPORT_MESSAGES,
  transportModule,
  type TransportOptions,
  TransportStore,
  UNAVAILABLE_MESSAGES,
} from "@/mocks";

/**
 * The transport fleet and routes against a stubbed API: a vehicle with a document joins the fleet
 * and is retired, a staff member becomes a driver, a route gets its vehicle and driver, and its
 * stops are reordered from the keyboard. The stub (`transportModule`) answers as the server does;
 * whether the server agrees is the Django suite's job (`apps/transport/`).
 */

const MANAGER_PERMISSIONS: PermissionKey[] = [
  "transport.vehicle.view",
  "transport.vehicle.create",
  "transport.vehicle.update",
  "transport.vehicle.delete",
  "transport.driver.view",
  "transport.driver.create",
  "transport.driver.update",
  "transport.route.view",
  "transport.route.create",
  "transport.route.update",
  "transport.route.delete",
  "staff.staff.view",
];

const UPLOAD_URL = "https://files.example.test/upload-target";
const ALLOCATE_PATH = /\/routes\/[^/]+:allocate$/;
const REORDER_PATH = /\/routes\/[^/]+:reorder-stops$/;

function stubTransport(mockApi: MockApi, options: TransportOptions = {}) {
  const store = new TransportStore(options);
  mockApi.use(transportModule(store));
  return store;
}

/** A route with three stops, in order. */
function routeWithStops() {
  const route = buildRoute();
  const stops = ["Main Market", "Liberty", "Firdous Market"].map((name, index) =>
    buildRouteStop(route, {
      name,
      sequence: index + 1,
      pickup_time: `07:${String(30 + index)}:00`,
    }),
  );
  return { route, stops };
}

test.describe("a transport manager", () => {
  test.use({
    authUser: buildUser({
      id: uuid(),
      full_name: "Kamran Shah",
      permissions: MANAGER_PERMISSIONS,
      roles: [buildRole({ slug: "transport_manager", name: "Transport Manager", scope: "all" })],
    }),
  });

  test("adds a vehicle with its registration document, then retires it", async ({
    page,
    mockApi,
    transportVehiclesPage,
    signedIn: _signedIn,
  }) => {
    const store = stubTransport(mockApi);
    mockApi.use(filesModule({ uploadUrl: UPLOAD_URL }), jobsModule());
    await page.route(UPLOAD_URL, (route) => route.fulfill({ status: 200, body: "" }));

    await transportVehiclesPage.goto();
    await expect(page.getByText("No vehicles yet")).toBeVisible();
    await transportVehiclesPage.button("Add vehicle").click();
    const dialog = transportVehiclesPage.dialog("Add vehicle");
    await dialog.getByLabel("Registration number").fill("LEC-9");
    await dialog.getByLabel("Seats").fill("14");
    await dialog.getByLabel("Insurance expires").fill("2020-01-31");
    await dialog.getByLabel("Registration document").setInputFiles({
      name: "book.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("fake pdf bytes"),
    });
    await expect(dialog.getByText("book.pdf")).toBeVisible();
    await dialog.getByRole("button", { name: "Save" }).click();

    const row = transportVehiclesPage.row("LEC-9");
    await expect(row).toContainText("Expired");
    await expect(transportVehiclesPage.button("Download LEC-9's registration")).toBeVisible();
    expect(store.vehicles[0]).toMatchObject({ capacity: 14, campus_id: null });
    expect(store.vehicles[0]?.registration_file_id).toBeTruthy();

    await transportVehiclesPage.button("Retire LEC-9").click();
    await transportVehiclesPage
      .confirm("Retire LEC-9?")
      .getByRole("button", { name: "Retire vehicle" })
      .click();
    await expect(row).toContainText("Retired");
    await expect(transportVehiclesPage.button("Edit LEC-9")).toHaveCount(0);
  });

  test("keeps the fleet's filters in the link", async ({
    page,
    mockApi,
    transportVehiclesPage,
    signedIn: _signedIn,
  }) => {
    stubTransport(mockApi, {
      vehicles: [
        buildVehicle({ registration_no: "NEW-1", insurance_expiry: "2099-01-31" }),
        buildVehicle({ registration_no: "OLD-1", insurance_expiry: "2020-01-31" }),
      ],
    });

    await transportVehiclesPage.goto();
    await expect(transportVehiclesPage.row("NEW-1")).toBeVisible();
    await transportVehiclesPage.pick("Expiry", "Insurance due or expired");
    await expect(transportVehiclesPage.row("NEW-1")).toHaveCount(0);
    await page.reload();

    await expect(transportVehiclesPage.row("OLD-1")).toBeVisible();
    await expect(transportVehiclesPage.row("NEW-1")).toHaveCount(0);
  });

  test("registers a staff member as a driver, who needs a licence", async ({
    mockApi,
    transportDriversPage,
    signedIn: _signedIn,
  }) => {
    const staff = buildStaff({ id: uuid(), first_name: "Aslam", last_name: "Khan" });
    const store = stubTransport(mockApi, { staffNames: { [staff.id]: "Aslam Khan" } });
    mockApi.use(staffModule({ staff: [staff] }));

    await transportDriversPage.goto();
    await transportDriversPage.button("Register staff member").click();
    const dialog = transportDriversPage.dialog("Register staff member");
    await transportDriversPage.pickStaff("Aslam Khan");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(
      dialog.getByText("A driver needs a licence number and an expiry date."),
    ).toHaveCount(2);

    await dialog.getByLabel("Licence number").fill("LHR-778");
    await dialog.getByLabel("Licence expires").fill("2099-01-31");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(transportDriversPage.row("Aslam Khan")).toContainText("LHR-778");
    expect(store.drivers[0]).toMatchObject({ staff_id: staff.id, transport_role: "driver" });
  });

  test("allocates a route: a refusal shows under the person it is about, then it is covered", async ({
    page,
    mockApi,
    transportRoutesPage,
    signedIn: _signedIn,
  }) => {
    const vehicle = buildVehicle();
    const away = buildDriver({ staff_name: "Imran Ali", employee_number: "EMP-0001" });
    const driver = buildDriver();
    const attendant = buildDriver({
      staff_name: "Nadia Bibi",
      employee_number: "EMP-0009",
      transport_role: "attendant",
    });
    const route = buildRoute();
    stubTransport(mockApi, {
      vehicles: [vehicle],
      drivers: [away, driver, attendant],
      routes: [route],
      onLeave: [away.id],
    });

    await transportRoutesPage.goto();
    await expect(transportRoutesPage.row("Gulberg")).toContainText("No vehicle");
    await page.getByRole("link", { name: "Gulberg", exact: true }).click();
    await transportRoutesPage.button("Allocate vehicle and crew").click();
    const dialog = transportRoutesPage.dialog("Allocate Gulberg");
    await transportRoutesPage.pick("Vehicle", "LEB-1234 (40 seats)", dialog);
    await transportRoutesPage.pick("Driver", "Imran Ali (EMP-0001)", dialog);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(transportRoutesPage.select("Driver", dialog)).toHaveAccessibleDescription(
      UNAVAILABLE_MESSAGES.on_leave,
    );

    await transportRoutesPage.pick("Driver", "Aslam Khan (EMP-0007)", dialog);
    await transportRoutesPage.pick("Attendant", "Aslam Khan (EMP-0007)", dialog);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(transportRoutesPage.select("Attendant", dialog)).toHaveAccessibleDescription(
      TRANSPORT_MESSAGES.samePerson,
    );

    await transportRoutesPage.pick("Attendant", "Nadia Bibi (EMP-0009)", dialog);
    const request = page.waitForRequest((r) => isApiCall(r, "POST", ALLOCATE_PATH));
    await dialog.getByRole("button", { name: "Save" }).click();

    expect((await request).postDataJSON()).toEqual({
      vehicle_id: vehicle.id,
      driver_id: driver.id,
      attendant_id: attendant.id,
    });
    await expect(page.getByText("Covered", { exact: true })).toBeVisible();
  });

  test("reorders stops by dragging from the keyboard, and flags a time out of order", async ({
    page,
    mockApi,
    transportRoutesPage,
    signedIn: _signedIn,
  }) => {
    const { route, stops } = routeWithStops();
    stubTransport(mockApi, { routes: [route], stops: [...stops] });

    await transportRoutesPage.goto({ path: transportRoutesPage.routePath(route.id) });
    await expect(transportRoutesPage.stops).toHaveCount(3);
    const request = page.waitForRequest((r) => isApiCall(r, "POST", REORDER_PATH));
    await transportRoutesPage.button("Drag Main Market to reorder").focus();
    await page.keyboard.press("Space");
    await expect(page.getByText("Main Market is over position 1.")).toBeAttached();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText("Main Market is over position 2.")).toBeAttached();
    await page.keyboard.press("Space");

    expect((await request).postDataJSON()).toEqual({
      stop_ids: [stops[1]?.id, stops[0]?.id, stops[2]?.id],
    });
    await expect(transportRoutesPage.stops.first()).toContainText("Liberty");
    await expect(transportRoutesPage.stop("Main Market")).toContainText(
      "Pickup time is earlier than the stop before",
    );
  });

  test("puts the order back when a reorder is refused", async ({
    mockApi,
    transportRoutesPage,
    signedIn: _signedIn,
  }) => {
    const { route, stops } = routeWithStops();
    const store = stubTransport(mockApi, { routes: [route], stops: [...stops] });

    await transportRoutesPage.goto({ path: transportRoutesPage.routePath(route.id) });
    await expect(transportRoutesPage.stops).toHaveCount(3);
    // Someone else adds a stop: the page's list is no longer the whole route.
    store.stops.push(buildRouteStop(route, { name: "Kalma Chowk", sequence: 4 }));
    await transportRoutesPage.button("Move Main Market down").click();

    await expect(
      transportRoutesPage.alert.filter({ hasText: TRANSPORT_MESSAGES.wrongStopList }),
    ).toBeVisible();
    await expect(transportRoutesPage.stops).toHaveCount(4);
    await expect(transportRoutesPage.stops.first()).toContainText("Main Market");
    // Only a real browser drops focus from a button that becomes `disabled`.
    await expect(transportRoutesPage.button("Move Main Market down")).toBeFocused();
  });
});

test.describe("a manager of one campus", () => {
  test.use({
    authUser: buildUser({
      id: uuid(),
      permissions: MANAGER_PERMISSIONS,
      roles: [
        buildRole({
          slug: "transport_manager",
          name: "Transport Manager",
          scope: `campus:${ORG_IDS.mainCampus}`,
        }),
      ],
    }),
  });

  test("is told why a vehicle shared by every campus cannot be retired", async ({
    mockApi,
    transportVehiclesPage,
    signedIn: _signedIn,
  }) => {
    stubTransport(mockApi, { vehicles: [buildVehicle({ campus_id: null })], campusScoped: true });

    await transportVehiclesPage.goto();
    await transportVehiclesPage.button("Retire LEB-1234").click();
    const confirm = transportVehiclesPage.confirm("Retire LEB-1234?");
    await confirm.getByRole("button", { name: "Retire vehicle" }).click();

    await expect(confirm).toContainText(TRANSPORT_MESSAGES.sharedRecord);
  });
});

test.describe("a driver", () => {
  test.use({
    authUser: buildUser({
      id: uuid(),
      permissions: ["transport.route.view"],
      roles: [buildRole({ slug: "driver", name: "Driver", scope: "own" })],
    }),
  });

  test("reads their route and its stops, with nothing to change", async ({
    page,
    mockApi,
    transportRoutesPage,
    signedIn: _signedIn,
  }) => {
    const { route, stops } = routeWithStops();
    const self = buildDriver();
    route.driver_id = self.id;
    stubTransport(mockApi, {
      routes: [route, buildRoute({ name: "Johar Town" })],
      stops,
      drivers: [self],
      crewStaffId: self.staff_id,
    });

    await transportRoutesPage.goto();
    await expect(transportRoutesPage.row("Gulberg")).toBeVisible();
    await expect(transportRoutesPage.row("Johar Town")).toHaveCount(0);
    await expect(transportRoutesPage.button("Edit Gulberg")).toHaveCount(0);
    await expect(transportRoutesPage.button("Add route")).toHaveCount(0);
    await page.getByRole("link", { name: "Gulberg", exact: true }).click();

    await expect(transportRoutesPage.stops).toHaveCount(3);
    await expect(transportRoutesPage.button("Add stop")).toHaveCount(0);
    await expect(transportRoutesPage.button("Move Main Market down")).toHaveCount(0);
    await expect(transportRoutesPage.button("Allocate vehicle and crew")).toHaveCount(0);
  });
});
