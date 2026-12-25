import { ApiError } from "@schoolhub/api-client";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { downloadFile } from "@/lib/helpers";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { CAMPUS_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import {
  EXPORT,
  fetchJob,
  JOB_ID,
  REGISTER_RUN,
  renderReports,
  reports,
  tooLarge,
} from "./reports-support";

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<object>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const REPORT_URL = `/inventory/reports?campus=${CAMPUS_ID}`;
const QUERY = { kind: "asset-register", campusId: CAMPUS_ID };

function job(overrides: Partial<BackgroundJobRecord>): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "inventory.report-export",
    status: "succeeded",
    progress: 100,
    result: { result_file_id: "file-1", rows: 1, format: "csv" },
    error: null,
    created_at: "2026-12-26T09:00:00Z",
    started_at: "2026-12-26T09:00:01Z",
    ...overrides,
  };
}

/** The `Idempotency-Key` of every export asked for so far. */
const sentKeys = () => reports.exportReport.mock.calls.map(([, , key]) => key);

const exportCsv = () => screen.findByRole("button", { name: "Export CSV" });

/** Clicks Export CSV once the export before it has settled. */
async function clickWhenReady(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  });
  await user.click(screen.getByRole("button", { name: "Export CSV" }));
}

beforeEach(() => {
  jest.clearAllMocks();
  reports.fetchReport.mockResolvedValue(REGISTER_RUN);
  reports.exportReport.mockResolvedValue({ jobId: JOB_ID });
  reports.fetchExportDownloadUrl.mockResolvedValue("https://files.example/report.csv");
  fetchJob.mockResolvedValue(job({}));
});

describe("inventory report export", () => {
  it("export button needs the export key", async () => {
    await renderReports(REPORT_URL);
    expect(await screen.findByRole("table", { name: "Asset register report" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Export/ })).not.toBeInTheDocument();
    cleanup();

    await renderReports(REPORT_URL, EXPORT);
    await exportCsv();
    const names = screen.getAllByRole("button", { name: /^Export/ }).map((b) => b.textContent);
    expect(names).toEqual(["Export CSV", "Export XLSX", "Export PDF"]);
  });

  it("exports the filters on screen and downloads the job's own file", async () => {
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        "https://files.example/report.csv",
        "inventory-report-asset-register.csv",
      );
    });
    expect(reports.exportReport).toHaveBeenCalledWith(QUERY, "csv", expect.any(String));
    expect(reports.fetchExportDownloadUrl).toHaveBeenCalledWith(JOB_ID);
  });

  it("offers the export of a report too large to show", async () => {
    reports.fetchReport.mockRejectedValue(tooLarge());
    const user = await renderReports(REPORT_URL, EXPORT);

    expect(
      await screen.findByText(/more than 1,000 rows.*Export it as a file/),
    ).toBeInTheDocument();
    await user.click(await exportCsv());
    await waitFor(() => {
      expect(reports.exportReport).toHaveBeenCalledWith(QUERY, "csv", expect.any(String));
    });
  });

  it("shows a fixed message for a failed job, never the job's own error text", async () => {
    fetchJob.mockResolvedValue(job({ status: "failed", result: null, error: "OSError: bucket" }));
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The export of Asset register (CSV) failed.");
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("downloads a running export under its own name after another report is opened", async () => {
    let finish: (record: BackgroundJobRecord) => void = () => undefined;
    fetchJob.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());
    await waitFor(() => {
      expect(fetchJob).toHaveBeenCalledTimes(1);
    });
    // The next report never loads, so nothing of the first one stays on screen.
    reports.fetchReport.mockReturnValue(new Promise(() => undefined));
    await pick(user, "Report", "Stock valuation");
    expect(await screen.findByText("Running the report…")).toBeInTheDocument();
    finish(job({}));

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        "https://files.example/report.csv",
        "inventory-report-asset-register.csv",
      );
    });
  });

  it("exports another report while the first still runs, and keeps each one's state", async () => {
    fetchJob.mockResolvedValue(job({ status: "running", progress: 40, result: null }));
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());
    expect(await screen.findByRole("button", { name: "Exporting CSV…" })).toBeInTheDocument();

    await pick(user, "Report", "Stock valuation");
    expect(await exportCsv()).toBeEnabled();
    await user.click(await exportCsv());
    await waitFor(() => {
      expect(reports.exportReport).toHaveBeenLastCalledWith(
        { ...QUERY, kind: "stock-valuation" },
        "csv",
        expect.any(String),
      );
    });

    await pick(user, "Report", "Purchasing by supplier");
    expect(await exportCsv()).toBeEnabled();
    await pick(user, "Report", "Asset register");
    expect(await screen.findByRole("button", { name: "Exporting CSV…" })).toBeDisabled();
    expect(reports.exportReport).toHaveBeenCalledTimes(2);
  });

  it("offers no export while the dates can't run", async () => {
    const period = "/inventory/reports?kind=procurement&from=2026-12-02&to=";
    await renderReports(`${period}2026-12-03`, EXPORT);
    await exportCsv();
    cleanup();

    await renderReports(`${period}2026-12-01`, EXPORT);
    expect(await screen.findByText("These dates can't run")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Export/ })).not.toBeInTheDocument();
  });

  it("starts no second export while the first is running", async () => {
    reports.exportReport.mockReturnValue(new Promise(() => undefined));
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());

    const running = await screen.findByRole("button", { name: "Exporting CSV…" });
    await user.click(running);
    expect(running).toBeDisabled();
    expect(reports.exportReport).toHaveBeenCalledTimes(1);
  });

  it("sends one export for two clicks that land before the button is disabled", async () => {
    await renderReports(REPORT_URL, EXPORT);
    const button = await exportCsv();
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledTimes(1);
    });
    expect(reports.exportReport).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("retries a lost answer with the same key, and starts the next export with a new one", async () => {
    reports.exportReport.mockRejectedValueOnce(
      new ApiError({ code: "network_error", message: "Lost", status: 0, url: "/export" }),
    );
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledTimes(1);
    });
    await clickWhenReady(user);
    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledTimes(1);
    });
    await clickWhenReady(user);
    await waitFor(() => {
      expect(reports.exportReport).toHaveBeenCalledTimes(3);
    });

    const [lost, retried, next] = sentKeys();
    expect(retried).toBe(lost);
    expect(next).not.toBe(lost);
  });

  it("gives each format its own key, and a refused export a new one", async () => {
    reports.exportReport.mockRejectedValue(
      new ApiError({ code: "conflict", message: "Used", status: 409, url: "/export" }),
    );
    const user = await renderReports(REPORT_URL, EXPORT);
    await user.click(await exportCsv());
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledTimes(1);
    });
    await clickWhenReady(user);
    await user.click(await screen.findByRole("button", { name: "Export PDF" }));

    await waitFor(() => {
      expect(reports.exportReport).toHaveBeenCalledTimes(3);
    });
    expect(new Set(sentKeys()).size).toBe(3);
  });
});
