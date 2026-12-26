import { act, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { Paths } from "@/config/paths";
import { ApiError, Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { ROUTE_ID, routeManifest, routeRecord } from "@/test-fixtures/transport";
import { stubObjectUrls } from "@/test-utils";

import { heldReply, OTHER_ROUTE_ID, pickIn } from "../../__tests__/rides-test-support";
import {
  asUser,
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  refusal,
  renderTransport,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { MyRouteScreen } from "../my-route-screen";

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

const fetchRoutes = mocked(Services.transportRoutes.fetchActiveRoutes);
const fetchManifest = mocked(Services.transportRoutes.fetchManifest);
const downloadManifest = mocked(Services.transportRoutes.downloadManifest);
const reportDelay = mocked(Services.transportRoutes.reportDelay);

const openMyRoute = () => renderTransport(<MyRouteScreen />);

/** Opens Report delay and fills it in. */
async function fillDelay(minutes = "20") {
  const user = await openMyRoute();
  await user.click(await screen.findByRole("button", { name: "Report delay" }));
  const dialog = await screen.findByRole("dialog", { name: "Report a delay on Gulberg" });
  await user.type(within(dialog).getByLabelText("Minutes late"), minutes);
  await pickIn(user, dialog, "Reason", "Traffic");
  return { user, dialog, submit: within(dialog).getByRole("button", { name: "Tell families" }) };
}

describe("my route", () => {
  beforeEach(() => {
    stubTransport("/transport/my-route", "transport.route.view", "transport.trip-alert.create");
    fetchRoutes.mockResolvedValue([routeRecord({ shift: "morning" })]);
    fetchManifest.mockImplementation((_id, shift) => Promise.resolve(routeManifest({ shift })));
  });

  it("shows it is loading", async () => {
    fetchRoutes.mockReturnValue(new Promise(() => undefined));
    await openMyRoute();

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("tells a driver with no route so, and asks for no riders", async () => {
    fetchRoutes.mockResolvedValue([]);
    await openMyRoute();

    expect(await screen.findByText("You have no route")).toBeInTheDocument();
    expect(fetchManifest).not.toHaveBeenCalled();
  });

  it.each(["transport.route.update", "transport.report.view"] as const)(
    "does not show every route as one's own to a holder of %s",
    async (key) => {
      asUser("transport.route.view", key);
      await openMyRoute();

      expect(screen.getByRole("link", { name: "Open routes" })).toHaveAttribute(
        "href",
        Paths.TRANSPORT_ROUTES,
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(fetchRoutes).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an outage", new Error("down"), "Your route couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s and offers a retry", async (_case, error, message) => {
    fetchRoutes.mockRejectedValueOnce(error);
    const user = await openMyRoute();

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Gulberg" })).toBeInTheDocument();
  });

  it("lists each rider with their stop, time and a number to call", async () => {
    const [rider] = routeManifest().riders;
    if (!rider) throw new Error("the fixture has a rider");
    fetchManifest.mockResolvedValue(
      routeManifest({
        riders: [
          rider,
          { ...rider, student_name: "Bilal Raza", emergency_phone: null, time: null },
        ],
      }),
    );
    await openMyRoute();

    const items = within(await screen.findByRole("list", { name: "Riders" })).getAllByRole(
      "listitem",
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("07:30, Main Market");
    expect(items[0]).toHaveTextContent("Grade 4 B");
    expect(
      screen.getByRole("link", { name: /Call the emergency contact of Ayesha Khan/ }),
    ).toHaveAttribute("href", "tel:+92 300 1112223");
    expect(items[1]).toHaveTextContent("No phone number");
    expect(screen.getByText("Morning, December 25th, 2026: 2 riders")).toBeInTheDocument();
    expect(fetchManifest).toHaveBeenCalledWith(ROUTE_ID, "morning");
  });

  it("reads the other run's riders when it is chosen", async () => {
    fetchRoutes.mockResolvedValue([routeRecord({ shift: "both" })]);
    const user = await openMyRoute();
    await screen.findByRole("list", { name: "Riders" });

    await user.click(screen.getByRole("radio", { name: "Morning" }));
    await user.click(screen.getByRole("radio", { name: "Afternoon" }));

    expect(await screen.findByText(/^Afternoon, /)).toBeInTheDocument();
    expect(fetchManifest).toHaveBeenCalledWith(ROUTE_ID, "afternoon");
  });

  describe("on a page left open", () => {
    const comeBack = () => {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      });
    };
    const setClock = (iso: string) => {
      jest.setSystemTime(new Date(iso));
    };

    beforeEach(() => {
      jest.useFakeTimers({ advanceTimers: true, now: new Date("2026-12-21T06:00:00") });
      fetchRoutes.mockResolvedValue([routeRecord({ shift: "both" })]);
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it("reads today's routes and riders again when the driver comes back", async () => {
      await openMyRoute();
      await screen.findByText("Ayesha Khan");
      const [rider] = routeManifest().riders;
      if (!rider) throw new Error("the fixture has a rider");
      fetchManifest.mockResolvedValue(
        routeManifest({ riders: [{ ...rider, student_name: "Bilal Raza" }] }),
      );
      const routeReads = fetchRoutes.mock.calls.length;

      setClock("2026-12-22T06:00:00");
      comeBack();

      expect(await screen.findByText("Bilal Raza")).toBeInTheDocument();
      expect(screen.queryByText("Ayesha Khan")).not.toBeInTheDocument();
      expect(fetchRoutes.mock.calls.length).toBeGreaterThan(routeReads);
    });

    it("moves on to the next run by the clock", async () => {
      await openMyRoute();
      expect(await screen.findByText(/^Morning, /)).toBeInTheDocument();

      setClock("2026-12-21T13:00:00");
      comeBack();

      expect(await screen.findByText(/^Afternoon, /)).toBeInTheDocument();
    });

    it("keeps a picked run for the day, not for the next one", async () => {
      const user = await openMyRoute();
      await user.click(await screen.findByRole("radio", { name: "Afternoon" }));

      setClock("2026-12-21T07:00:00");
      comeBack();
      expect(await screen.findByText(/^Afternoon, /)).toBeInTheDocument();

      setClock("2026-12-22T06:00:00");
      comeBack();
      expect(await screen.findByText(/^Morning, /)).toBeInTheDocument();
    });

    it("ends the day of a pick at the device's midnight, not at UTC's", async () => {
      // Already the 22nd in UTC (jest runs in New York).
      setClock("2026-12-21T20:30:00");
      const user = await openMyRoute();
      await user.click(await screen.findByRole("radio", { name: "Morning" }));
      await user.click(screen.getByRole("radio", { name: "Afternoon" }));

      setClock("2026-12-22T06:00:00");
      comeBack();
      expect(await screen.findByText(/^Morning, /)).toBeInTheDocument();
    });

    it("counts a pick for the day it was made on a page left on screen overnight", async () => {
      const user = await openMyRoute();
      await screen.findByText(/^Morning, /);

      setClock("2026-12-22T06:00:00");
      await user.click(screen.getByRole("radio", { name: "Afternoon" }));
      comeBack();
      expect(await screen.findByText(/^Afternoon, /)).toBeInTheDocument();
    });
  });

  it("keeps two routes apart, one of them with no rider today", async () => {
    fetchRoutes.mockResolvedValue([
      routeRecord({ shift: "morning" }),
      routeRecord({ id: OTHER_ROUTE_ID, name: "Johar Town", shift: "morning" }),
    ]);
    fetchManifest.mockImplementation((id) =>
      Promise.resolve(routeManifest(id === ROUTE_ID ? {} : { route_id: id, riders: [] })),
    );
    await openMyRoute();

    const empty = await screen.findByRole("region", { name: "Johar Town" });
    expect(await within(empty).findByText("Nobody rides this run today")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Gulberg" })).getByText("Ayesha Khan"),
    ).toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The riders couldn't be loaded."],
    [
      "a run the route no longer makes",
      refusal("shift", "This route does not run in the morning."),
      "This route does not run in the morning.",
    ],
  ])("explains %s in place of the riders", async (_case, error, message) => {
    fetchManifest.mockRejectedValue(error);
    await openMyRoute();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Riders" })).not.toBeInTheDocument();
  });

  it("offers no Report delay without its key", async () => {
    asUser("transport.route.view");
    await openMyRoute();
    await screen.findByRole("list", { name: "Riders" });

    expect(screen.queryByRole("button", { name: "Report delay" })).not.toBeInTheDocument();
  });

  it("saves the run's PDF, and says when it cannot", async () => {
    const restoreUrls = stubObjectUrls("blob:riders");
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    downloadManifest
      .mockResolvedValueOnce(new Blob(["pdf"]))
      .mockRejectedValueOnce(new Error("down"));
    const user = await openMyRoute();
    const download = await screen.findByRole("button", { name: "Riders PDF: Morning" });

    await user.click(download);
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect(click.mock.contexts[0]).toHaveProperty("download", "Gulberg-morning.pdf");
    expect(downloadManifest).toHaveBeenCalledWith(ROUTE_ID, "morning");
    await user.click(await screen.findByRole("button", { name: "Riders PDF: Morning" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The PDF couldn't be downloaded.");
    });
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    restoreUrls();
  });

  describe("reporting a delay", () => {
    it("tells the families once, though the button is tapped twice, and reads again", async () => {
      const reply = heldReply({ riders: 12 });
      reportDelay.mockReturnValue(reply.pending);
      const { user, submit } = await fillDelay();
      const reads = fetchManifest.mock.calls.length;

      await user.dblClick(submit);
      reply.finish();

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("The families of 12 riders are being told.");
      });
      expect(reportDelay.mock.calls).toEqual([
        [ROUTE_ID, { shift: "morning", minutes: 20, reason: "traffic" }, expect.any(String)],
      ]);
      await waitFor(() => {
        expect(fetchManifest.mock.calls.length).toBeGreaterThan(reads);
      });
    });

    it("says when there was nobody to tell", async () => {
      reportDelay.mockResolvedValue({ riders: 0 });
      const { user, submit } = await fillDelay();

      await user.click(submit);

      await waitFor(() => {
        expect(toast.warning).toHaveBeenCalledWith(
          "Nobody rides this run today, so no message was sent.",
        );
      });
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("retries with the same key", async () => {
      reportDelay.mockRejectedValue(new Error("offline"));
      const { user, submit } = await fillDelay();

      for (const times of [1, 2]) {
        await user.click(submit);
        await waitFor(() => {
          expect(reportDelay).toHaveBeenCalledTimes(times);
        });
        await waitFor(() => {
          expect(submit).toBeEnabled();
        });
      }

      const [first, second] = reportDelay.mock.calls.map(([, , key]) => key);
      expect(second).toBe(first);
    });

    it.each(["4", "181", "ten"])("refuses %s minutes without calling the API", async (minutes) => {
      const { user, dialog, submit } = await fillDelay(minutes);

      await user.click(submit);

      expect(
        await within(dialog).findByText("Enter a whole number from 5 to 180."),
      ).toBeInTheDocument();
      expect(reportDelay).not.toHaveBeenCalled();
    });

    it.each([
      ["under the run", "shift", "This route does not run in the morning."],
      ["as the form's message", "non_field", "An inactive route is not running."],
    ])("shows a refusal %s and reads the route again", async (_where, field, issue) => {
      reportDelay.mockRejectedValue(refusal(field, issue));
      const { user, dialog, submit } = await fillDelay();
      const reads = fetchRoutes.mock.calls.length;

      await user.click(submit);

      expect(await within(dialog).findByText(issue)).toBeInTheDocument();
      await waitFor(() => {
        expect(fetchRoutes.mock.calls.length).toBeGreaterThan(reads);
      });
    });
  });

  it("keeps the riders on screen when a refresh loses the connection", async () => {
    fetchManifest
      .mockResolvedValueOnce(routeManifest())
      .mockRejectedValue(
        new ApiError({ code: "server_error", message: "Down", status: 503, url: "/routes" }),
      );
    reportDelay.mockResolvedValue({ riders: 1 });
    const { user, submit } = await fillDelay();

    await user.click(submit);

    await waitFor(() => {
      expect(fetchManifest.mock.calls.length).toBeGreaterThan(1);
    });
    // Let the failed read reach the screen before looking.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.queryByText("The riders couldn't be loaded.")).not.toBeInTheDocument();
  });
});
