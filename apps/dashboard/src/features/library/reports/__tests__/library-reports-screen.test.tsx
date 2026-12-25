import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import {
  FILE_URL,
  finishedJob,
  JOB_ID,
  watchDownloads,
} from "@/features/library/__tests__/library-operations-support";
import { asUser, stubLibraryReads } from "@/features/library/__tests__/library-test-support";
import { Services, type LibraryReportKind } from "@/services";
import {
  fieldError,
  MAIN_CAMPUS_ID,
  serverError,
} from "@/services/modules/library/__tests__/library-fixtures";
import { REPORT_RUNS } from "@/services/modules/library/__tests__/report-fixtures";
import { mocked, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { LibraryReportsScreen } from "../library-reports-screen";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const reports = Services.libraryReports;
const CLASS_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REPORTS_URL = "/library/reports";

const REFERENCE_KEYS: PermissionKey[] = [
  "library.book.view",
  "school.campus.view",
  "school.class.view",
];
const REPORT_KEYS: PermissionKey[] = ["library.report.view", "library.report.export"];
const FINE_KEYS: PermissionKey[] = ["library.fine-report.view", "library.fine-report.export"];

async function renderReports() {
  renderWithProviders(
    <>
      <UserLoaded />
      <LibraryReportsScreen />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

/** The latest report asked for. */
const lastQuery = () => mocked(reports.fetchReport).mock.lastCall?.[0];
const factOf = (label: string) => screen.getByText(label, { selector: "dt" }).closest("div");

interface KindCase {
  kind: LibraryReportKind;
  table: string;
  cells: string[];
  /** A total and its value. */
  total: [label: string, value: string];
}

const KINDS: KindCase[] = [
  {
    kind: "circulation",
    table: "Circulation report",
    cells: ["December 2026", "Student", "Grade 5", "12", "4"],
    total: ["Returned", "9"],
  },
  {
    kind: "overdue",
    table: "Overdue loans report",
    cells: ["Emma", "ACC-000002", "Shared by all campuses", "Ayesha Khan", "8 to 30 days late"],
    total: ["Fines paid", "3 fines"],
  },
  {
    kind: "utilization",
    table: "Use of the collection report",
    cells: ["Emma", "Jane Austen", "Fiction", "14"],
    total: ["Loans per active student", "—"],
  },
  {
    kind: "stock-audit",
    table: "Stock audits report",
    cells: ["Whole school", "Every category", "7.5%"],
    total: ["Audits closed", "1"],
  },
];

describe("library reports", () => {
  beforeEach(() => {
    setUrl(REPORTS_URL);
    asUser(...REFERENCE_KEYS, ...REPORT_KEYS, ...FINE_KEYS);
    stubLibraryReads();
    mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([
      { id: CLASS_ID, name: "Grade 5" },
    ]);
    mocked(reports.fetchReport)
      .mockReset()
      .mockImplementation((query) => Promise.resolve(REPORT_RUNS[query.kind]));
    mocked(reports.exportReport).mockReset();
  });

  it.each(KINDS)("$kind shows its rows and totals", async ({ kind, table, cells, total }) => {
    setUrl(`${REPORTS_URL}?kind=${kind}`);
    await renderReports();

    const rows = within(await screen.findByRole("table", { name: table }));
    for (const cell of cells) expect(rows.getByText(cell)).toBeInTheDocument();
    expect(factOf(total[0])).toHaveTextContent(total[1]);
  });

  describe("filters", () => {
    it("a link's filters and page are the ones asked for", async () => {
      mocked(reports.fetchReport).mockResolvedValue({
        ...REPORT_RUNS.circulation,
        pagination: { page: 2, page_size: 10, total_count: 11, total_pages: 2 },
      });
      setUrl(
        `${REPORTS_URL}?from=2026-11-01&to=2026-11-30&campus=${MAIN_CAMPUS_ID}&class=${CLASS_ID}&member=student&page=2`,
      );
      await renderReports();

      expect(await screen.findByText("Grade 5", { selector: "bdi" })).toBeInTheDocument();
      expect(mocked(reports.fetchReport)).toHaveBeenLastCalledWith(
        {
          kind: "circulation",
          startDate: "2026-11-01",
          endDate: "2026-11-30",
          campusId: MAIN_CAMPUS_ID,
          categoryId: undefined,
          classId: CLASS_ID,
          memberType: "student",
          view: undefined,
        },
        { page: 2, pageSize: 10 },
      );
      expect(screen.getByText("11 rows")).toBeInTheDocument();
    });

    it("no dates means the server's own period, and says which", async () => {
      const user = await renderReports();
      expect(await screen.findByText(/covers the last 30 days/)).toBeInTheDocument();
      expect(lastQuery()).toMatchObject({ startDate: undefined, endDate: undefined });

      await user.click(screen.getByRole("tab", { name: "Stock audits" }));

      expect(await screen.findByText(/covers the last 365 days/)).toBeInTheDocument();
    });

    it("a filter's list that fails to load is named, and is read again on Try again", async () => {
      mocked(Services.dashboard.fetchCampuses).mockRejectedValueOnce(serverError());
      mocked(Services.schoolOrganization.fetchClasses).mockRejectedValueOnce(serverError());
      const user = await renderReports();

      const alert = await screen.findByRole("alert");
      await waitFor(() => {
        expect(alert).toHaveTextContent("The classes couldn't be loaded.");
      });
      expect(alert).toHaveTextContent("The campuses couldn't be loaded.");
      expect(alert).not.toHaveTextContent("The categories");
      await user.click(within(alert).getByRole("button", { name: "Try again" }));

      await waitFor(() => {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
      await pick(user, "Campus", "Main Campus");
      await waitFor(() => {
        expect(lastQuery()).toMatchObject({ campusId: MAIN_CAMPUS_ID });
      });
      await pick(user, "Class", "Grade 5");
      expect(urlParam("class")).toBe(CLASS_ID);
    });

    it("a report without a class filter doesn't report the class list's failure", async () => {
      mocked(Services.schoolOrganization.fetchClasses).mockRejectedValue(serverError());
      const user = await renderReports();
      expect(await screen.findByRole("alert")).toHaveTextContent("The classes couldn't be loaded.");

      await user.click(screen.getByRole("tab", { name: "Stock audits" }));

      await waitFor(() => {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
    });

    it("one date alone isn't sent, and asks for the other", async () => {
      await renderReports();
      await screen.findByRole("table");
      mocked(reports.fetchReport).mockClear();

      fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01" } });
      expect(await screen.findByText("Check the dates")).toBeInTheDocument();
      expect(mocked(reports.fetchReport)).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-30" } });
      expect(await screen.findByRole("table")).toBeInTheDocument();
      expect(lastQuery()).toMatchObject({ startDate: "2026-11-01", endDate: "2026-11-30" });
      expect(urlParam("from")).toBe("2026-11-01");
    });

    it("a change of report drops the filters it doesn't take", async () => {
      setUrl(`${REPORTS_URL}?member=staff&page=2`);
      const user = await renderReports();
      await screen.findByRole("table");

      await user.click(screen.getByRole("tab", { name: "Use of the collection" }));

      expect(await screen.findByText("Jane Austen")).toBeInTheDocument();
      expect(urlParam("kind")).toBe("utilization");
      expect(urlParam("member")).toBeNull();
      expect(urlParam("page")).toBeNull();
      expect(screen.getByRole("combobox", { name: "Titles listed" })).toHaveTextContent(
        "Most borrowed first",
      );
      await pick(user, "Titles listed", "Never borrowed in the period");
      await waitFor(() => {
        expect(lastQuery()).toMatchObject({ kind: "utilization", view: "idle" });
      });
    });
  });

  describe("states", () => {
    it("another report's rows never stand under the one picked", async () => {
      const user = await renderReports();
      await screen.findByText("December 2026");
      mocked(reports.fetchReport).mockImplementation(() => new Promise(() => {}));

      await user.click(screen.getByRole("tab", { name: "Overdue loans" }));

      expect(await screen.findByText("Loading the report")).toBeInTheDocument();
      expect(screen.queryByText("December 2026")).not.toBeInTheDocument();
    });

    it("the totals are marked as out of date while new filters load", async () => {
      const user = await renderReports();
      await screen.findByText("December 2026");
      const totals = factOf("Returned")?.closest("[aria-busy]");
      expect(totals).toHaveAttribute("aria-busy", "false");
      mocked(reports.fetchReport).mockImplementation(() => new Promise(() => {}));

      await pick(user, "Borrower type", "Staff");

      await waitFor(() => {
        expect(totals).toHaveAttribute("aria-busy", "true");
      });
      expect(screen.getByText("December 2026")).toBeInTheDocument();
    });

    it("tells a report with no rows from one that failed", async () => {
      mocked(reports.fetchReport).mockResolvedValue({
        ...REPORT_RUNS.circulation,
        rows: [],
        pagination: { page: 1, page_size: 10, total_count: 0, total_pages: 1 },
      });
      const user = await renderReports();
      expect(await screen.findByText(/Nothing matches these filters/)).toBeInTheDocument();

      mocked(reports.fetchReport).mockRejectedValue(serverError());
      await user.click(screen.getByRole("tab", { name: "Overdue loans" }));
      const retry = await screen.findByRole("button", { name: "Try again" });
      expect(screen.queryByText(/Nothing matches these filters/)).not.toBeInTheDocument();

      mocked(reports.fetchReport).mockResolvedValue(REPORT_RUNS.overdue);
      await user.click(retry);
      expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
    });

    it("a refused filter shows the server's own reason", async () => {
      mocked(reports.fetchReport).mockRejectedValue(
        fieldError("end_date", "The period ends before it starts."),
      );
      await renderReports();

      expect(await screen.findByText("The period ends before it starts.")).toBeInTheDocument();
    });
  });

  describe("exports", () => {
    it("exports the report on screen with its filters, in the formats the API writes", async () => {
      setUrl(`${REPORTS_URL}?kind=overdue&campus=${MAIN_CAMPUS_ID}`);
      mocked(reports.exportReport).mockResolvedValue({ jobId: JOB_ID });
      mocked(reports.fetchExportUrl).mockResolvedValue(FILE_URL);
      mocked(Services.jobs.fetchJob).mockResolvedValue(finishedJob());
      const { downloads, stop } = watchDownloads();
      const user = await renderReports();

      await user.click(await screen.findByRole("button", { name: "Export CSV" }));

      await waitFor(() => {
        expect(downloads()).toEqual([{ href: FILE_URL, name: "library-report-overdue.csv" }]);
      });
      stop();
      expect(mocked(reports.exportReport)).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "overdue", campusId: MAIN_CAMPUS_ID }),
        "csv",
      );
      expect(mocked(reports.fetchExportUrl)).toHaveBeenCalledWith(JOB_ID);
      expect(screen.getByRole("button", { name: "Export XLSX" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Export PDF" })).not.toBeInTheDocument();
    });

    it("a job that fails says so, and the export can be started again", async () => {
      mocked(reports.exportReport).mockResolvedValue({ jobId: JOB_ID });
      mocked(Services.jobs.fetchJob).mockResolvedValue(
        finishedJob({ status: "failed", result: null, error: "Traceback" }),
      );
      const user = await renderReports();

      await user.click(await screen.findByRole("button", { name: "Export CSV" }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("The export of Circulation (CSV) failed.");
      });
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    });
  });

  describe("permissions", () => {
    it("an accountant sees only the overdue report, whatever the link says", async () => {
      asUser(...FINE_KEYS);
      setUrl(`${REPORTS_URL}?kind=circulation`);
      await renderReports();

      expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
      expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Overdue loans"]);
      const asked = mocked(reports.fetchReport).mock.calls.map(([query]) => query.kind);
      expect(new Set(asked)).toEqual(new Set(["overdue"]));
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    });

    it("the other reports' key doesn't open the overdue one", async () => {
      asUser(...REPORT_KEYS);
      setUrl(`${REPORTS_URL}?kind=overdue`);
      await renderReports();

      expect(await screen.findByText("December 2026")).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "Overdue loans" })).not.toBeInTheDocument();
    });

    it("each export takes its own report's key", async () => {
      asUser("library.report.view", "library.fine-report.view", "library.fine-report.export");
      const user = await renderReports();
      await screen.findByText("December 2026");
      expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: "Overdue loans" }));

      expect(await screen.findByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    });

    it("a filter's list is read only with its own key", async () => {
      asUser(...REPORT_KEYS);
      await renderReports();

      expect(await screen.findByRole("combobox", { name: "Borrower type" })).toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Campus" })).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Class" })).not.toBeInTheDocument();
      expect(mocked(Services.dashboard.fetchCampuses)).not.toHaveBeenCalled();
      expect(mocked(Services.schoolOrganization.fetchClasses)).not.toHaveBeenCalled();
      expect(mocked(Services.bookCategories.fetchAllCategories)).not.toHaveBeenCalled();
    });

    it("a viewer with neither key is told, and nothing is requested", async () => {
      asUser("library.book.view");
      await renderReports();

      expect(await screen.findByText("No reports to show")).toBeInTheDocument();
      expect(mocked(reports.fetchReport)).not.toHaveBeenCalled();
    });
  });
});
