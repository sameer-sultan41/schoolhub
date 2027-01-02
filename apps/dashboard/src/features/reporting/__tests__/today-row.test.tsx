import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TodayRow } from "@/features/reporting/home/today-row";
import { Services, type HomeTileReading } from "@/services";
import {
  attendanceReading,
  attendanceToday,
  feesCollected,
  feesReading,
  libraryOverdue,
  overdueReading,
} from "@/services/modules/reporting/home-tiles/__tests__/home-tiles-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { refetchAll, renderWithClient, renderWithProviders } from "@/test-utils";
import { asUser, refusal, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const fetchTiles = mocked(Services.homeTiles.fetchTiles);
const fetchTile = mocked(Services.homeTiles.fetchTile);

const VIEWER: PermissionKey[] = ["reports.dashboard.view", "reports.report.run"];
const FAILED = "This figure could not be loaded.";

const READINGS: Record<string, () => Promise<HomeTileReading>> = {
  "attendance.today": () => Promise.resolve(attendanceReading()),
  "fees.collected-this-month": () => Promise.resolve(feesReading()),
  "library.overdue": () => Promise.resolve(overdueReading()),
};

/** Answers each tile from `READINGS`, with `changed` in place of some. */
function stubReadings(changed: typeof READINGS = {}) {
  fetchTile.mockImplementation((key) => {
    const read = { ...READINGS, ...changed }[key];
    return read ? read() : Promise.reject(new Error(`no reading for ${key}`));
  });
}

function renderRow() {
  renderWithProviders(
    <>
      <UserLoaded />
      <TodayRow />
    </>,
  );
  return userEvent.setup();
}

/** The card called `name`. */
async function findTile(name: string) {
  const card = (await screen.findByText(name)).closest("li");
  if (!card) throw new Error(`no tile for ${name}`);
  return within(card);
}

describe("the home page's figures", () => {
  beforeEach(() => {
    stubReporting("/dashboard");
    asUser(VIEWER);
    fetchTiles.mockResolvedValue([attendanceToday, feesCollected, libraryOverdue]);
    stubReadings();
  });

  it("shows each figure in its own format, with its name and the school's date", async () => {
    renderRow();

    const attendance = await findTile("Attendance today");
    expect(await attendance.findByText("4.5%")).toBeInTheDocument();
    expect(attendance.getByText("Absent, of those marked today")).toBeInTheDocument();
    expect(attendance.getByText("Registers not complete: 3")).toBeInTheDocument();
    expect(attendance.getByText("As of December 26th, 2026")).toBeInTheDocument();
    const fees = await findTile("Fees collected this month");
    expect(await fees.findByText("125,000.50")).toBeInTheDocument();
    expect(fees.getByText("Confirmed payments, less refunds")).toBeInTheDocument();
  });

  it("links each tile to its report, with the tile's period", async () => {
    renderRow();
    await findTile("Attendance today");

    expect(screen.getByRole("link", { name: "Open: Attendance by class" })).toHaveAttribute(
      "href",
      "/reports/attendance.class-summary?period=today",
    );
    expect(screen.getByRole("link", { name: "Open: Overdue library books" })).toHaveAttribute(
      "href",
      "/reports/library.overdue",
    );
  });

  it("tile hidden when not returned", async () => {
    fetchTiles.mockResolvedValue([libraryOverdue]);
    renderRow();

    expect(await (await findTile("Overdue books")).findByText("0")).toBeInTheDocument();
    expect(screen.queryByText("Attendance today")).not.toBeInTheDocument();
    expect(fetchTile).toHaveBeenCalledTimes(1);
  });

  it("one failing tile leaves others visible, and is read again on its own", async () => {
    stubReadings({ "fees.collected-this-month": () => Promise.reject(refusal(500, "error")) });
    const user = renderRow();

    const fees = await findTile("Fees collected this month");
    expect(await fees.findByText(FAILED)).toBeInTheDocument();
    expect(fees.queryByText(/^0/)).not.toBeInTheDocument();
    expect(await (await findTile("Attendance today")).findByText("4.5%")).toBeInTheDocument();

    stubReadings();
    fetchTile.mockClear();
    await user.click(fees.getByRole("button", { name: "Try again" }));

    expect(screen.getByRole("group", { name: "Fees collected this month" })).toHaveFocus();
    expect(await fees.findByText("125,000.50")).toBeInTheDocument();
    expect(fees.queryByText(FAILED)).not.toBeInTheDocument();
    expect(fetchTile.mock.calls).toEqual([["fees.collected-this-month"]]);
  });

  it("a tile the viewer may no longer see has no Try again", async () => {
    stubReadings({ "library.overdue": () => Promise.reject(refusal(403, "permission_denied")) });
    renderRow();

    const overdue = await findTile("Overdue books");
    expect(await overdue.findByText(FAILED)).toBeInTheDocument();
    expect(overdue.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("shows no figure while one loads", async () => {
    stubReadings({ "library.overdue": () => new Promise(() => {}) });
    renderRow();

    const overdue = await findTile("Overdue books");
    expect(overdue.getByText("Loading")).toBeInTheDocument();
    expect(overdue.queryByText("0")).not.toBeInTheDocument();
    expect(overdue.queryByText("Nothing to measure yet")).not.toBeInTheDocument();
  });

  it("says when there is nothing to measure yet, and keeps the second figure", async () => {
    stubReadings({ "attendance.today": () => Promise.resolve(attendanceReading(null)) });
    renderRow();

    const attendance = await findTile("Attendance today");
    expect(await attendance.findByText("Nothing to measure yet")).toBeInTheDocument();
    expect(attendance.getByText("Registers not complete: 3")).toBeInTheDocument();
  });

  it("names a tile newer than this build by its server title", async () => {
    fetchTiles.mockResolvedValue([
      { ...libraryOverdue, key: "website.visits" as never, title: "Website visits" },
    ]);
    stubReadings({ "website.visits": () => Promise.resolve(overdueReading("2")) });
    renderRow();

    expect(await (await findTile("Website visits")).findByText("2")).toBeInTheDocument();
  });

  it("asks for nothing and shows nothing without the permission", async () => {
    asUser(["reports.report.run"]);
    renderRow();
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
    expect(fetchTiles).not.toHaveBeenCalled();
  });

  it.each([
    ["no tile", () => fetchTiles.mockResolvedValue([])],
    ["reporting turned off", () => fetchTiles.mockRejectedValue(refusal(403, "module_disabled"))],
  ])("shows nothing, and no error, with %s", async (_case, stub) => {
    stub();
    const { queryClient } = renderWithClient(<TodayRow />);
    await waitFor(() => {
      expect(fetchTiles).toHaveBeenCalled();
    });
    await refetchAll(queryClient);

    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says so when the tiles cannot be read, and reads them again", async () => {
    fetchTiles.mockRejectedValueOnce(refusal(0, "network_error"));
    const user = renderRow();

    expect(await screen.findByText(/We could not reach the server/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("region", { name: "Today" })).toBeInTheDocument();
  });
});
