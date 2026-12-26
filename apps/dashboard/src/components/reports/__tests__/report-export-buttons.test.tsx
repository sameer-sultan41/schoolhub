import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { ApiError, Services } from "@/services";
import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithClient, renderWithProviders } from "@/test-utils";

import { ReportExportButtons } from "../report-export-buttons";
import { ReportExportsProvider } from "../report-exports-provider";

jest.mock("sonner", () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(() => "stall-toast"),
    dismiss: jest.fn(),
  },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ jobs: ["fetchJob", "fetchFileDownloadUrl"] }),
);

const fetchJob = mocked(Services.jobs.fetchJob);
const fetchFileDownloadUrl = mocked(Services.jobs.fetchFileDownloadUrl);

const JOB_ID = "77777777-dddd-4eee-8fff-000000000001";
const FILE_ID = "88888888-dddd-4eee-8fff-000000000001";

const POLL_MS = 2000;

const exportJob = (status: JobStatus, id = JOB_ID): BackgroundJobRecord => ({
  id,
  job_type: "some.report-export",
  created_at: "2026-12-20T09:00:00Z",
  started_at: "2026-12-20T09:00:01Z",
  status,
  progress: status === "succeeded" ? 100 : 40,
  result: status === "succeeded" ? { result_file_id: FILE_ID } : null,
  error: null,
});

const offline = new ApiError({
  code: "network_error",
  message: "offline",
  status: 0,
  url: "/jobs/1",
});

describe("ReportExportButtons", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("starts the format picked, polls its job and downloads the file", async () => {
    const start = jest.fn().mockResolvedValue({ jobId: JOB_ID });
    const filenameFor = jest.fn((format: string) => `report.${format}`);
    fetchJob.mockResolvedValue(exportJob("succeeded"));
    fetchFileDownloadUrl.mockResolvedValue("https://storage.test/report.xlsx");
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderWithProviders(
      <ReportExportButtons
        module="some-reports"
        report={{ kind: "a" }}
        label={{ title: "Report A" }}
        start={start}
        filenameFor={filenameFor}
      />,
    );
    const user = userEvent.setup();

    expect(screen.getByRole("group", { name: "Export the report" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));

    expect(start).toHaveBeenCalledWith("xlsx");
    await waitFor(() => {
      expect(fetchFileDownloadUrl).toHaveBeenCalledWith(FILE_ID);
    });
    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalled();
    });
    expect(filenameFor).toHaveBeenCalledWith("xlsx");
    clickSpy.mockRestore();
  });

  it("offers only the formats given", () => {
    renderWithProviders(
      <ReportExportButtons
        module="some-reports"
        report={{ kind: "a" }}
        label={{ title: "Report A" }}
        start={jest.fn()}
        filenameFor={() => "report"}
        formats={["csv", "xlsx"]}
      />,
    );

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Export CSV",
      "Export XLSX",
    ]);
  });

  it("disables every format with the reason as its title", () => {
    const start = jest.fn();
    renderWithProviders(
      <ReportExportButtons
        module="some-reports"
        report={{ kind: "a" }}
        label={{ title: "Report A" }}
        start={start}
        filenameFor={(format) => `report.${format}`}
        disabledReason="No export for you."
      />,
    );

    for (const name of ["Export CSV", "Export XLSX", "Export PDF"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button.parentElement).toHaveAttribute("title", "No export for you.");
    }
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    [{ title: "Trial balance", to: "2026-12-20" }, "Trial balance, December 20th, 2026 (CSV)"],
    [
      { title: "Collection", from: "2026-12-20", to: "2026-12-20" },
      "Collection, December 20th, 2026 (CSV)",
    ],
    [{ title: "Grants" }, "Grants (CSV)"],
  ])("names the export of %j in its toast", async (label, name) => {
    fetchJob.mockResolvedValue(exportJob("failed"));
    renderWithProviders(
      <ReportExportButtons
        module="some-reports"
        report={{ kind: "a" }}
        label={label}
        start={jest.fn().mockResolvedValue({ jobId: JOB_ID })}
        filenameFor={(format) => `report.${format}`}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Export CSV" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(`The export of ${name} failed.`);
    });
  });

  it("turns only Export PDF off, and says why, for a report over the PDF limit", () => {
    renderWithProviders(
      <ReportExportButtons
        module="some-reports"
        report={{ kind: "a" }}
        label={{ title: "Report A" }}
        start={jest.fn()}
        filenameFor={(format) => `report.${format}`}
        exceedsPdfLimit
      />,
    );

    const pdf = screen.getByRole("button", { name: "Export PDF" });
    expect(pdf).toBeDisabled();
    expect(pdf).toHaveAccessibleDescription("A PDF holds at most 2,000 rows. Export CSV or XLSX.");
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
  });
});

describe("an export the reader moves on from", () => {
  const start = jest.fn<Promise<{ jobId: string }>, [string]>();
  let clickSpy: jest.SpyInstance;

  /** The page with report `kind` on screen, or with none. */
  const page = (kind: string | null) => (
    <ReportExportsProvider>
      {kind !== null && (
        <ReportExportButtons
          key={kind}
          module="some-reports"
          report={{ kind }}
          label={{ title: kind, from: "2026-12-01", to: "2026-12-20" }}
          start={() => start(kind)}
          filenameFor={(format) => `${kind}.${format}`}
        />
      )}
    </ReportExportsProvider>
  );
  const savedAs = () =>
    clickSpy.mock.contexts.map((link) => (link as unknown as HTMLAnchorElement).download);
  const nextPoll = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(POLL_MS);
    });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ advanceTimers: true });
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fetchJob.mockReset();
    start.mockReset();
    start.mockResolvedValue({ jobId: JOB_ID });
    fetchFileDownloadUrl.mockResolvedValue("https://storage.test/report.xlsx");
  });
  afterEach(() => {
    clickSpy.mockRestore();
    jest.useRealTimers();
  });

  it.each(["attendance", null])(
    "finishes as its own report while %s is on screen",
    async (next) => {
      fetchJob.mockResolvedValueOnce(exportJob("running"));
      fetchJob.mockResolvedValue(exportJob("succeeded"));
      const { rerender } = renderWithClient(page("leave"));
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: "Export XLSX" }));
      await waitFor(() => {
        expect(fetchJob).toHaveBeenCalledTimes(1);
      });

      rerender(page(next));
      await nextPoll();

      await waitFor(() => {
        expect(savedAs()).toEqual(["leave.xlsx"]);
      });
      expect(toast.success).toHaveBeenCalledWith(
        "Exported leave, December 1st, 2026 to December 20th, 2026 (XLSX).",
      );
    },
  );

  it("shows as running on its own report only", async () => {
    fetchJob.mockResolvedValue(exportJob("running"));
    const { rerender } = renderWithClient(page("leave"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));
    expect(await screen.findByRole("button", { name: "Exporting XLSX…" })).toBeDisabled();

    rerender(page("attendance"));
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();

    rerender(page("leave"));
    expect(screen.getByRole("button", { name: "Exporting XLSX…" })).toBeDisabled();
  });

  it("can be checked again on its own report when a poll fails, without a second job", async () => {
    fetchJob.mockRejectedValueOnce(offline);
    fetchJob.mockResolvedValue(exportJob("succeeded"));
    const { rerender } = renderWithClient(page("leave"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));
    await screen.findByRole("button", { name: "Check XLSX export" });
    expect(toast.error).not.toHaveBeenCalled();

    rerender(page("attendance"));
    rerender(page("leave"));
    await user.click(screen.getByRole("button", { name: "Check XLSX export" }));

    await waitFor(() => {
      expect(savedAs()).toEqual(["leave.xlsx"]);
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith("stall-toast");
    expect(await screen.findByRole("button", { name: "Export XLSX" })).toBeEnabled();
  });

  it.each([
    ["the time limit passes", 120_000, null],
    ["the server can't be reached", POLL_MS, offline],
  ])(
    "can be checked again from its toast when %s, with no buttons left",
    async (_, ms, failure) => {
      fetchJob.mockResolvedValueOnce(exportJob("running"));
      if (failure) fetchJob.mockRejectedValue(failure);
      else fetchJob.mockResolvedValue(exportJob("running"));
      const { rerender } = renderWithClient(page("leave"));
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: "Export XLSX" }));
      await waitFor(() => {
        expect(fetchJob).toHaveBeenCalledTimes(1);
      });

      rerender(page(null));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
      await waitFor(() => {
        expect(toast.warning).toHaveBeenCalledWith(
          "The export of leave, December 1st, 2026 to December 20th, 2026 (XLSX) couldn't be checked. It may still be running.",
          expect.objectContaining({ duration: Infinity }),
        );
      });
      expect(toast.error).not.toHaveBeenCalled();

      fetchJob.mockResolvedValue(exportJob("succeeded"));
      const action = mocked(toast.warning).mock.calls[0]?.[1]?.action as {
        label: string;
        onClick: () => void;
      };
      expect(action.label).toBe("Check again");
      act(() => {
        action.onClick();
      });

      await waitFor(() => {
        expect(savedAs()).toEqual(["leave.xlsx"]);
      });
      expect(start).toHaveBeenCalledTimes(1);
    },
  );

  it("fails, with nothing to check again, when the server refuses the poll", async () => {
    fetchJob.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/jobs/1" }),
    );
    renderWithClient(page("leave"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "The export of leave, December 1st, 2026 to December 20th, 2026 (XLSX) failed.",
      );
    });
    expect(toast.warning).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Export XLSX" })).toBeEnabled();
  });

  it("runs beside another report's export, and each saves its own file", async () => {
    const status: Record<string, JobStatus> = { leave: "running", attendance: "running" };
    start.mockImplementation((kind) => Promise.resolve({ jobId: kind }));
    fetchJob.mockImplementation((id) =>
      Promise.resolve({
        ...exportJob(status[id] ?? "failed", id),
        result: { result_file_id: `${id}-file` },
      }),
    );
    fetchFileDownloadUrl.mockImplementation((id) => Promise.resolve(`https://storage.test/${id}`));
    const links = () =>
      clickSpy.mock.contexts.map((link) => (link as unknown as HTMLAnchorElement).href);
    const { rerender } = renderWithClient(page("leave"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));
    rerender(page("attendance"));
    await user.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => {
      expect(fetchJob).toHaveBeenCalledWith("attendance");
    });

    status.attendance = "succeeded";
    await nextPoll();
    await waitFor(() => {
      expect(links()).toEqual(["https://storage.test/attendance-file"]);
    });
    expect(toast.success).toHaveBeenLastCalledWith(
      "Exported attendance, December 1st, 2026 to December 20th, 2026 (XLSX).",
    );

    status.leave = "succeeded";
    await nextPoll();
    await waitFor(() => {
      expect(links()).toEqual([
        "https://storage.test/attendance-file",
        "https://storage.test/leave-file",
      ]);
    });
    expect(toast.success).toHaveBeenLastCalledWith(
      "Exported leave, December 1st, 2026 to December 20th, 2026 (XLSX).",
    );
  });

  it("frees the button when it can't be started or its job fails", async () => {
    start.mockRejectedValueOnce(new Error("offline"));
    fetchJob.mockResolvedValue({ ...exportJob("failed"), error: "Traceback" });
    renderWithClient(page("leave"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    await user.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenLastCalledWith("The export could not be started.");
    });
    await user.click(await screen.findByRole("button", { name: "Export XLSX" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenLastCalledWith(
        "The export of leave, December 1st, 2026 to December 20th, 2026 (XLSX) failed.",
      );
    });
    expect(await screen.findByRole("button", { name: "Export XLSX" })).toBeEnabled();
    expect(start).toHaveBeenCalledTimes(2);
  });
});
