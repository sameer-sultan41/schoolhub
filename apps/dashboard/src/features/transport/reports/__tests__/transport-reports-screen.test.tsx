import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services, type InlineTransportReport, type TransportReportKind } from "@/services";
import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";
import { addIsoDays } from "@/services/shared/transport";
import { lastArg, mocked, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { CAMPUS_ID, reconciliationRow, ROUTE_ID, VEHICLE_ID } from "@/test-fixtures/transport";
import type { createNavigationMock } from "@/test-utils";

import {
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  notFound,
  renderTransport,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { TransportReportsScreen } from "../transport-reports-screen";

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

const runReport = mocked(Services.transportReports.runTransportReport);
const exportReport = mocked(Services.transportReports.exportTransportReport);
const fetchDownloadUrl = mocked(Services.transportReports.fetchTransportReportDownloadUrl);
const fetchJob = mocked(Services.jobs.fetchJob);

const JOB_ID = "77777777-0000-4000-8000-000000000001";
const today = todayIsoDate();
const SEPTEMBER = "from=2026-09-01&to=2026-09-30";

const fleet: InlineTransportReport = {
  kind: "fleet-register",
  rows: [
    {
      kind: "fleet-register",
      vehicle_id: VEHICLE_ID,
      registration_no: "LEB-1234",
      vehicle_type: "bus",
      make_model: "",
      capacity: 40,
      campus_name: null,
      ownership: "leased",
      status: "in_maintenance",
      insurance_expiry: null,
      fitness_expiry: null,
    },
  ],
};
const routes: InlineTransportReport = {
  kind: "route-utilization",
  rows: [
    {
      kind: "route-utilization",
      route_id: ROUTE_ID,
      route_name: "Gulberg",
      campus_name: "Main campus",
      shift: "both",
      status: "active",
      registration_no: "LEB-1234",
      seats: 40,
      seats_taken: 12,
      seats_free: 28,
      utilization_percent: "30.0",
    },
    {
      kind: "route-utilization",
      route_id: "eeeeeeee-0000-4000-8000-000000000002",
      route_name: "Johar Town",
      campus_name: "Main campus",
      shift: "morning",
      status: "active",
      registration_no: null,
      seats: null,
      seats_taken: 3,
      seats_free: null,
      utilization_percent: null,
    },
  ],
};
const costs: InlineTransportReport = {
  kind: "maintenance-cost",
  rows: [
    {
      kind: "maintenance-cost",
      vehicle_id: VEHICLE_ID,
      registration_no: "LEB-1234",
      campus_name: "Main campus",
      jobs: 2,
      cost: "5000.00",
      tax_amount: "800.00",
      total: "5800.00",
      distance_km: null,
      cost_per_km: null,
      downtime_days: 3,
    },
  ],
};

function job(status: JobStatus): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "transport.report-export",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status,
    progress: status === "succeeded" ? 100 : 40,
    result: status === "succeeded" ? { result_file_id: "f1", rows: 2400, format: "csv" } : null,
    error: status === "failed" ? "KeyError: boom" : null,
  };
}

const openReport = (kind: TransportReportKind) =>
  renderTransport(<TransportReportsScreen kind={kind} />);

/** `openReport` on `query`, as a viewer who may export. */
function stubReport(kind: TransportReportKind, query = "") {
  stubTransport(
    `/transport/reports/${kind}${query ? `?${query}` : ""}`,
    "transport.report.view",
    "transport.report.export",
  );
}

describe("transport reports", () => {
  beforeEach(() => {
    stubReport("fleet-register");
    runReport.mockResolvedValue(fleet);
  });

  it("opens the fleet register on arrival, a shared vehicle under every campus", async () => {
    await openReport("fleet-register");
    await screen.findByText("LEB-1234");

    expect(runReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "fleet-register" }));
    expect(rowOf("LEB-1234").getByText("All campuses")).toBeInTheDocument();
    expect(rowOf("LEB-1234").getByText("In maintenance")).toBeInTheDocument();
    expect(rowOf("LEB-1234").getByText("Leased")).toBeInTheDocument();
  });

  it("shows today's seats, and no percentage for a route with no vehicle", async () => {
    stubReport("route-utilization");
    runReport.mockResolvedValue(routes);
    await openReport("route-utilization");
    await screen.findByText("Gulberg");

    expect(runReport).toHaveBeenCalledWith(expect.objectContaining({ on: today }));
    expect(rowOf("Gulberg").getByText("30%")).toBeInTheDocument();
    expect(rowOf("Johar Town").getByText("No vehicle")).toBeInTheDocument();
    expect(rowOf("Johar Town").queryByText(/%/)).not.toBeInTheDocument();
  });

  it("waits for Run on a report over a range, then runs its last 30 days", async () => {
    stubReport("maintenance-cost");
    runReport.mockResolvedValue(costs);
    const user = await openReport("maintenance-cost");
    expect(screen.getByText("Choose the dates and run the report")).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Run report" }));

    await screen.findByText("LEB-1234");
    expect(lastArg(runReport)).toEqual(
      expect.objectContaining({ startDate: addIsoDays(today, -29), endDate: today }),
    );
    expect(urlParam("from")).toBe(addIsoDays(today, -29));
    expect(rowOf("LEB-1234").getByText("5,800.00")).toBeInTheDocument();
  });

  it.each([
    ["2026-09-30", "2026-09-01", "The range ends before it starts."],
    ["2025-09-01", "2026-09-02", "Choose at most 366 days."],
  ])("holds Run for %s to %s", async (from, to, problem) => {
    stubReport("maintenance-cost", `from=${from}&to=${to}`);
    await openReport("maintenance-cost");

    expect(screen.getByText(problem)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run report" })).toBeDisabled();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("says the rows are from the last run once an option changes, until it is run", async () => {
    const user = await openReport("fleet-register");
    await screen.findByText("LEB-1234");

    await pick(user, "Status", "Retired");
    await pick(user, "Campus", "Main campus");
    expect(await screen.findByText(/The options changed\./)).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Run report" }));

    await waitFor(() => {
      expect(lastArg(runReport)).toEqual(
        expect.objectContaining({ status: "retired", campusId: CAMPUS_ID }),
      );
    });
    expect(screen.queryByText(/The options changed\./)).not.toBeInTheDocument();
  });

  it("runs the day chosen", async () => {
    stubReport("route-utilization");
    runReport.mockResolvedValue(routes);
    const user = await openReport("route-utilization");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-09-15" } });

    await user.click(screen.getByRole("button", { name: "Run report" }));

    await waitFor(() => {
      expect(lastArg(runReport)).toEqual(expect.objectContaining({ on: "2026-09-15" }));
    });
  });

  it("keeps the range and the campus when another report opens", async () => {
    stubReport("maintenance-cost", `${SEPTEMBER}&campus=${CAMPUS_ID}&page=3`);
    runReport.mockResolvedValue(costs);
    const user = await openReport("maintenance-cost");

    await user.click(screen.getByRole("tab", { name: "Billing reconciliation" }));

    const navigation = jest.requireMock<ReturnType<typeof createNavigationMock>>("next/navigation");
    expect(navigation.useRouter().push).toHaveBeenCalledWith(
      `/transport/reports/billing-reconciliation?${SEPTEMBER}&campus=${CAMPUS_ID}`,
    );
  });

  it("says when a report has no row", async () => {
    runReport.mockResolvedValue({ kind: "fleet-register", rows: [] });
    await openReport("fleet-register");

    expect(await screen.findByText("Nothing matches these options.")).toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The report couldn't be run."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s and offers a retry", async (_case, error, message) => {
    runReport.mockRejectedValueOnce(error);
    const user = await openReport("fleet-register");

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("LEB-1234")).toBeInTheDocument();
  });

  describe("the billing reconciliation", () => {
    beforeEach(() => {
      stubReport("billing-reconciliation", SEPTEMBER);
    });

    const withRows = (...rows: ReturnType<typeof reconciliationRow>[]) => {
      runReport.mockResolvedValue({ kind: "billing-reconciliation", rows });
    };

    it.each([
      ["no price", { over_billed_amount: null }, "A ride has no price."],
      ["no fee head", { unbilled_amount: "3500.00" }, "No transport fee head."],
      ["a ride passed over", {}, "A ride was left off the invoice."],
    ])("says which reason a month has no fee for: %s", async (_case, amounts, reason) => {
      withRows(reconciliationRow({ state: "no_fee_set", ...amounts }));
      await openReport("billing-reconciliation");
      await screen.findByText("Ayesha Khan");

      expect(rowOf("Ayesha Khan").getByText("No fee set")).toBeInTheDocument();
      expect(rowOf("Ayesha Khan").getByText(reason)).toBeInTheDocument();
    });

    it("shows a dash, not zero, for the over-billed amount of a ride with no price", async () => {
      withRows(reconciliationRow({ state: "no_fee_set", over_billed_amount: null }));
      await openReport("billing-reconciliation");
      await screen.findByText("Ayesha Khan");

      const cells = rowOf("Ayesha Khan").getAllByRole("cell");
      expect(cells.at(-1)).toHaveTextContent(/^—$/);
      expect(rowOf("Ayesha Khan").getByText("September 2026")).toBeInTheDocument();
    });

    it("explains every state in words", async () => {
      withRows(reconciliationRow());
      await openReport("billing-reconciliation");

      const legend = screen
        .getByRole("heading", { name: "What each state means" })
        .closest("div") as HTMLElement;
      const terms = within(legend)
        .getAllByRole("term")
        .map((term) => term.textContent);
      expect(terms).toEqual([
        "No fee set",
        "Billed too much",
        "No fee structure",
        "Needs Bill now",
        "Not invoiced yet",
        "Waived",
        "Billed",
      ]);
      expect(within(legend).getAllByRole("listitem")).toHaveLength(3);
    });
  });

  describe("files", () => {
    let click: jest.SpyInstance;

    beforeEach(() => {
      click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      fetchDownloadUrl.mockResolvedValue("https://storage.test/report");
    });
    afterEach(() => {
      click.mockRestore();
    });

    it("exports the report on screen and downloads it from transport's own link", async () => {
      exportReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(job("succeeded"));
      const user = await openReport("fleet-register");

      await user.click(await screen.findByRole("button", { name: "Export XLSX" }));

      await waitFor(() => {
        expect(click).toHaveBeenCalled();
      });
      expect(exportReport).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "fleet-register" }),
        "xlsx",
      );
      expect(fetchDownloadUrl).toHaveBeenCalledWith(JOB_ID);
      expect(Services.jobs.fetchFileDownloadUrl).not.toHaveBeenCalled();
    });

    it("shows a failed export's fixed message, never the job's own error", async () => {
      exportReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(job("failed"));
      const user = await openReport("fleet-register");

      await user.click(await screen.findByRole("button", { name: "Export CSV" }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("The export of Fleet register (CSV) failed.");
      });
      expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
      expect(fetchDownloadUrl).not.toHaveBeenCalled();
    });

    it("downloads a report too large to show from transport's own link", async () => {
      runReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(job("succeeded"));
      const user = await openReport("fleet-register");

      await user.click(await screen.findByRole("button", { name: "Download CSV" }));

      await waitFor(() => {
        expect(click).toHaveBeenCalled();
      });
      expect(fetchDownloadUrl).toHaveBeenCalledWith(JOB_ID);
      expect(Services.jobs.fetchFileDownloadUrl).not.toHaveBeenCalled();
    });

    it("says when the file's link is refused", async () => {
      runReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(job("succeeded"));
      fetchDownloadUrl.mockRejectedValue(notFound());
      const user = await openReport("fleet-register");

      await user.click(await screen.findByRole("button", { name: "Download CSV" }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
      });
      expect(click).not.toHaveBeenCalled();
    });

    it("says when the queued report could not be built", async () => {
      runReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(job("failed"));
      await openReport("fleet-register");

      expect(await screen.findByText("The report file couldn't be built.")).toBeInTheDocument();
      expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
    });

    it("disables export without its key", async () => {
      stubTransport("/transport/reports/fleet-register", "transport.report.view");
      runReport.mockResolvedValue(fleet);
      await openReport("fleet-register");

      expect(await screen.findByRole("button", { name: "Export CSV" })).toBeDisabled();
    });
  });
});
