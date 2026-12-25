import { expect, test } from "@/fixtures";
import { buildGuardianUser } from "@/data/factories";
import {
  ALL_PORTAL_MODULES_ON,
  AYESHA,
  BILAL,
  PORTAL_IDS,
  PortalStore,
  buildPortalChild,
  buildPortalRide,
  portalModule,
} from "@/mocks";

/**
 * A guardian's view of their child's school transport against a stubbed API: the ride, a change
 * waiting for approval, a child with no ride, and a school with transport off. Whose rides a
 * guardian may read is the Django suite's job.
 */

const PHONE = { width: 360, height: 740 };
/** No space to wrap at, and wider than the phone. */
const UNBROKEN_ROUTE = "ModelTownExtensionViaMainBoulevardGulbergAndLibertyMarket";

const REQUESTED_ROUTE = "Model Town Extension via Main Boulevard";
const waitingChange = buildPortalRide({
  id: PORTAL_IDS.rideRequest,
  state: "pending",
  replaces_current: true,
  route_name: REQUESTED_ROUTE,
  vehicle_registration_no: null,
  driver_name: null,
  monthly_fee: null,
  start_date: "2026-12-01",
});

const ayeshaRides = buildPortalChild(AYESHA.student, {
  transport: { rides: [buildPortalRide(), waitingChange] },
});

test.describe("a guardian's transport page", () => {
  test.use({ authUser: buildGuardianUser() });

  test("shows the ride and the waiting change, then the other child without a ride", async ({
    page,
    mockApi,
    portalPage,
    portalChildPage,
    signedIn: _signedIn,
  }) => {
    mockApi.use(portalModule(new PortalStore({ children: [ayeshaRides, BILAL] })));
    await portalPage.goto();
    await portalPage.tab("Transport").click();

    await expect(page).toHaveURL(`/portal/${PORTAL_IDS.ayesha}/transport`);
    const ride = portalChildPage.ride("Gulberg");
    await expect(ride).toContainText("Riding");
    await expect(ride).toContainText("Main Market, 07:10");
    await expect(ride).toContainText("LEA 1234");
    await expect(ride.getByText("Usual driver", { exact: true })).toBeVisible();
    await expect(ride).toContainText("Imran Butt");
    await expect(ride).toContainText("3,500.00");

    const request = portalChildPage.ride(REQUESTED_ROUTE);
    await expect(request).toContainText("Waiting for approval");
    await expect(request).toContainText("Until it is approved, the current ride stays as it is.");
    await expect(request).toContainText("Not set. Ask the school office.");
    await expect(request.getByText("Usual driver", { exact: true })).toHaveCount(0);

    await portalPage.chooseChild("Bilal Khan");

    await expect(page).toHaveURL(`/portal/${PORTAL_IDS.bilal}/transport`);
    await expect(page.getByText("No school transport", { exact: true })).toBeVisible();
    await expect(portalChildPage.ride("Gulberg")).toHaveCount(0);
  });

  test("says a switched-off route is not running, at home and on the page", async ({
    page,
    mockApi,
    portalPage,
    portalChildPage,
    signedIn: _signedIn,
  }) => {
    const ride = buildPortalRide({
      route_running: false,
      vehicle_registration_no: null,
      driver_name: null,
    });
    const child = buildPortalChild(AYESHA.student, { transport: { rides: [ride] } });
    mockApi.use(portalModule(new PortalStore({ children: [child] })));
    await portalPage.goto();
    const note = "This route is not running. Ask the school office.";
    const tile = page.getByRole("main").getByRole("link", { name: /^Transport/ });
    await expect(tile).toContainText(note);

    await tile.click();

    await expect(portalChildPage.ride("Gulberg")).toContainText(note);
    await expect(portalChildPage.ride("Gulberg")).not.toContainText("Riding");
  });

  test("has no tab, and a kept link says so, while the module is off", async ({
    page,
    mockApi,
    portalPage,
    signedIn: _signedIn,
  }) => {
    const store = new PortalStore({
      children: [buildPortalChild(AYESHA.student, { transport: null })],
      modules: { ...ALL_PORTAL_MODULES_ON, transport: false },
    });
    mockApi.use(portalModule(store));
    await page.goto(`/portal/${PORTAL_IDS.ayesha}/transport`);

    await expect(page.getByText("Transport isn't available", { exact: true })).toBeVisible();
    await expect(portalPage.tab("Fees")).toBeVisible();
    await expect(portalPage.tab("Transport")).toHaveCount(0);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: PHONE });

    test("fits a long unbroken route name and a waiting change at 360 px", async ({
      page,
      mockApi,
      portalPage,
      portalChildPage,
      signedIn: _signedIn,
    }) => {
      const child = buildPortalChild(AYESHA.student, {
        transport: { rides: [buildPortalRide({ route_name: UNBROKEN_ROUTE }), waitingChange] },
      });
      mockApi.use(portalModule(new PortalStore({ children: [child] })));
      await portalPage.goto();
      const tile = page.getByRole("main").getByRole("link", { name: /^Transport/ });
      await expect(tile).toContainText(UNBROKEN_ROUTE);
      expect(await portalPage.sidewaysOverflow()).toBeLessThanOrEqual(0);

      await tile.click();

      const ride = portalChildPage.ride(UNBROKEN_ROUTE);
      const request = portalChildPage.ride(REQUESTED_ROUTE);
      await expect(ride).toBeVisible();
      await expect(request).toContainText("Waiting for approval");
      expect(await portalPage.sidewaysOverflow()).toBeLessThanOrEqual(0);
      for (const card of [ride, request]) {
        const box = await card.boundingBox();
        expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(PHONE.width);
      }
    });
  });
});
