import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { ReportExportsProvider } from "@/components/reports/report-exports-provider";
import {
  button,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { CertificateReportKind } from "@/services";
import {
  REPORT_JOB_ID,
  reportJob,
} from "@/services/modules/certificate-reports/__tests__/certificate-reports-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { CertificateReportsScreen } from "../certificate-reports-screen";
import {
  DATES,
  exportReport,
  fetchJob,
  fetchReportUrl,
  openReport,
  reportUrl,
  runReport,
  stubReports,
} from "./certificate-reports-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

beforeEach(() => {
  stubReports();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("the file", () => {
  let click: jest.SpyInstance;
  beforeEach(() => {
    click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => {
    click.mockRestore();
  });

  it("exports the report on screen and fetches it from the report's own route", async () => {
    setUrl(reportUrl("issuance", DATES));
    exportReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    const user = await openReport("issuance");

    await user.click(await screen.findByRole("button", { name: "Export XLSX" }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(exportReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "issuance", startDate: "2026-12-01", endDate: "2026-12-21" }),
      "xlsx",
    );
    expect(fetchReportUrl).toHaveBeenCalledWith("issuance", REPORT_JOB_ID);
  });

  it("says an export failed without its raw error", async () => {
    setUrl(reportUrl("issuance", DATES));
    exportReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    fetchJob.mockResolvedValue(reportJob("failed"));
    const user = await openReport("issuance");

    await user.click(await screen.findByRole("button", { name: "Export PDF" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
    });
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("Traceback"));
    expect(click).not.toHaveBeenCalled();
  });

  it("offers a report too large to show as a file, from the same route", async () => {
    setUrl(reportUrl("revocations", DATES));
    runReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    const user = await renderScreen(<CertificateReportsScreen kind="revocations" />);
    expect(await screen.findByText(/more than 2,000 rows/)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(fetchReportUrl).toHaveBeenCalledWith("revocations", REPORT_JOB_ID);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("can't be a PDF when the report is too large to show", async () => {
    setUrl(reportUrl("revocations", DATES));
    runReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    await openReport("revocations");

    expect(await screen.findByRole("button", { name: "Export PDF" })).toBeDisabled();
    expect(
      screen.getByText("A PDF holds at most 2,000 rows. Export CSV or XLSX."),
    ).toBeInTheDocument();
    expect(button("Export CSV")).toBeEnabled();
  });

  it("still comes, as the first report's, after a change of tab", async () => {
    jest.useFakeTimers({ advanceTimers: true });
    setUrl(reportUrl("issuance", DATES));
    exportReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    fetchJob.mockResolvedValueOnce(reportJob("running"));
    // Keyed by kind and under the provider, as the page and the `(app)` layout render it.
    const tab = (kind: CertificateReportKind) => (
      <ReportExportsProvider>
        <CertificateReportsScreen key={kind} kind={kind} />
      </ReportExportsProvider>
    );
    const { rerender } = renderWithClient(tab("issuance"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByRole("button", { name: "Export XLSX" }));
    await waitFor(() => {
      expect(fetchJob).toHaveBeenCalledTimes(1);
    });

    rerender(tab("template-usage"));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect(fetchReportUrl).toHaveBeenCalledWith("issuance", REPORT_JOB_ID);
    expect((click.mock.contexts[0] as unknown as HTMLAnchorElement).download).toBe(
      "certificates-issuance-2026-12-01.xlsx",
    );
  });
});

describe("a report built as a file", () => {
  beforeEach(() => {
    setUrl(reportUrl("issuance", DATES));
    runReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
  });
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("is not built again by a reconnect, only by Run report", async () => {
    const user = await openReport("issuance");
    await screen.findByRole("button", { name: "Download CSV" });

    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await Promise.resolve();
    });
    await user.click(button("Run report"));

    await waitFor(() => {
      expect(button("Run report")).toBeEnabled();
    });
    expect(runReport).toHaveBeenCalledTimes(2);
  });

  it("is built again when Run report goes back to it", async () => {
    const user = await openReport("issuance");
    await screen.findByRole("button", { name: "Download CSV" });

    await pick(user, "Category", "Transfer certificate");
    await user.click(button("Run report"));
    await waitFor(() => {
      expect(runReport).toHaveBeenCalledTimes(2);
    });
    await pick(user, "Category", "All categories");
    await user.click(await screen.findByRole("button", { name: "Run report" }));

    await waitFor(() => {
      expect(runReport).toHaveBeenCalledTimes(3);
    });
    expect(runReport.mock.calls[2]?.[0]).toEqual(runReport.mock.calls[0]?.[0]);
  });
});
