import { act, screen, waitFor, within } from "@testing-library/react";

import {
  HR_CAMPUS_ID,
  HR_FILE_ID,
  HR_JOB_ID,
  hrAnomalies,
  hrSummary,
  leaveRegisterRow,
} from "@/services/modules/hr-reports/__tests__/hr-reports-fixtures";

import {
  asUser,
  EXPORT,
  exportHrReport,
  fetchFileDownloadUrl,
  fetchHrAnomalies,
  fetchJob,
  hrReportJob,
  moduleDisabled,
  renderHrReports,
  runHrReport,
  stubHrReportServices,
  summarizeHrReport,
  SUMMARIZE,
} from "./hr-reports-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ hrReportsServicesMock: () => unknown }>("./hr-reports-services-mock")
    .hrReportsServicesMock(),
);

const NOVEMBER_REGISTER = {
  kind: "leave-register",
  startDate: "2026-11-01",
  endDate: "2026-11-30",
};

const registerAnswer = { kind: "leave-register" as const, rows: [leaveRegisterRow()] };

describe("HrReportsScreen", () => {
  beforeEach(() => {
    stubHrReportServices();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("runs the report a shared link names and shows its rows", async () => {
    runHrReport.mockResolvedValue(registerAnswer);
    await renderHrReports();

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Hina Aslam")).toBeInTheDocument();
    expect(runHrReport).toHaveBeenCalledWith(expect.objectContaining(NOVEMBER_REGISTER));
  });

  it("export polls and downloads", async () => {
    // The job polls every 2s; fake timers reach the second poll without a real wait.
    jest.useFakeTimers({ advanceTimers: true });
    asUser(EXPORT);
    runHrReport.mockResolvedValue(registerAnswer);
    exportHrReport.mockResolvedValue({ jobId: HR_JOB_ID });
    fetchJob.mockResolvedValueOnce(hrReportJob("running"));
    fetchJob.mockResolvedValue(hrReportJob("succeeded"));
    fetchFileDownloadUrl.mockResolvedValue("https://storage.test/hr-leave-register.xlsx");
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = await renderHrReports();

    const exportXlsx = await screen.findByRole("button", { name: "Export XLSX" });
    await waitFor(() => {
      expect(exportXlsx).toBeEnabled();
    });
    await user.click(exportXlsx);

    await waitFor(() => {
      expect(exportHrReport).toHaveBeenCalledWith(
        expect.objectContaining(NOVEMBER_REGISTER),
        "xlsx",
      );
    });
    await waitFor(() => {
      expect(fetchJob).toHaveBeenCalledWith(HR_JOB_ID);
    });
    expect(fetchFileDownloadUrl).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => {
      expect(fetchFileDownloadUrl).toHaveBeenCalledWith(HR_FILE_ID);
    });
    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalled();
    });
    clickSpy.mockRestore();
  });

  it("polls a report too large to show, then offers its file", async () => {
    runHrReport.mockResolvedValue({ jobId: HR_JOB_ID });
    fetchJob.mockResolvedValue(hrReportJob("succeeded"));
    fetchFileDownloadUrl.mockResolvedValue("https://storage.test/hr-leave-register.csv");
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = await renderHrReports();

    expect(await screen.findByText(/A PDF holds at most 2,000 rows/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => {
      expect(fetchFileDownloadUrl).toHaveBeenCalledWith(HR_FILE_ID);
    });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    clickSpy.mockRestore();
  });

  it("disables export without hr.report.export", async () => {
    runHrReport.mockResolvedValue(registerAnswer);
    await renderHrReports();

    const button = await screen.findByRole("button", { name: "Export CSV" });
    expect(button).toBeDisabled();
    expect(exportHrReport).not.toHaveBeenCalled();
  });

  it("shows the AI summary, labelled AI-generated and read-only", async () => {
    asUser(SUMMARIZE);
    runHrReport.mockResolvedValue(registerAnswer);
    summarizeHrReport.mockResolvedValue({ summary: hrSummary(), budgetWarning: true });
    const user = await renderHrReports();

    await user.click(await screen.findByRole("button", { name: "Summarize report" }));

    expect(
      await screen.findByText("Leave rose in December, mostly annual leave in Science."),
    ).toBeInTheDocument();
    expect(screen.getByText("AI-generated, read-only")).toBeInTheDocument();
    expect(
      screen.getByText("The school is close to its AI usage limit for this month."),
    ).toBeInTheDocument();
    expect(summarizeHrReport).toHaveBeenCalledWith(expect.objectContaining(NOVEMBER_REGISTER));
  });

  it("labels each known AI fact from the messages and leaves an unknown one out", async () => {
    asUser(SUMMARIZE);
    runHrReport.mockResolvedValue(registerAnswer);
    summarizeHrReport.mockResolvedValue({
      summary: hrSummary({
        facts: {
          period_start: "2026-11-01",
          total_entitled_days: "1250.5",
          rows_shown: "40",
          mystery_metric: "7",
        },
      }),
      budgetWarning: false,
    });
    const user = await renderHrReports();

    await user.click(await screen.findByRole("button", { name: "Summarize report" }));

    const entitled = await screen.findByText("Days entitled");
    expect(entitled.nextElementSibling).toHaveTextContent("1,250.5");
    expect(screen.getByText("Period start").nextElementSibling).toHaveTextContent(
      "November 1st, 2026",
    );
    // Only the two known facts: rows_shown is internal and mystery_metric has no message.
    expect(entitled.closest("dl")?.querySelectorAll("dt")).toHaveLength(2);
    expect(screen.queryByText("mystery_metric")).not.toBeInTheDocument();
  });

  it("clears the AI summary when the same report is run again", async () => {
    asUser(SUMMARIZE);
    runHrReport.mockResolvedValue(registerAnswer);
    summarizeHrReport.mockResolvedValue({ summary: hrSummary(), budgetWarning: false });
    const user = await renderHrReports();
    await user.click(await screen.findByRole("button", { name: "Summarize report" }));
    await screen.findByText("Leave rose in December, mostly annual leave in Science.");

    await user.click(screen.getByRole("button", { name: "Run report" }));

    await waitFor(() => {
      expect(runHrReport).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(
        screen.queryByText("Leave rose in December, mostly annual leave in Science."),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Summarize report" })).toBeInTheDocument();
  });

  it("does not offer the summary without hr.report.summarize", async () => {
    runHrReport.mockResolvedValue(registerAnswer);
    await renderHrReports();

    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Summarize report" })).not.toBeInTheDocument();
  });

  it("summary panel hidden when flag off", async () => {
    asUser(SUMMARIZE);
    runHrReport.mockResolvedValue(registerAnswer);
    summarizeHrReport.mockRejectedValue(moduleDisabled("/hr-reports/summarize"));
    const user = await renderHrReports();

    await user.click(await screen.findByRole("button", { name: "Summarize report" }));

    await waitFor(() => {
      expect(screen.queryByText("AI summary")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Summarize report" })).not.toBeInTheDocument();
  });

  it("says why a summary failed for any other reason", async () => {
    asUser(SUMMARIZE);
    runHrReport.mockResolvedValue(registerAnswer);
    summarizeHrReport.mockRejectedValue(new Error("network"));
    const user = await renderHrReports();

    await user.click(await screen.findByRole("button", { name: "Summarize report" }));

    expect(await screen.findByText("We couldn't summarize this report.")).toBeInTheDocument();
    expect(screen.getByText("AI summary")).toBeInTheDocument();
  });

  it("anomaly evidence renders", async () => {
    runHrReport.mockResolvedValue(registerAnswer);
    await renderHrReports();

    expect(
      await screen.findByText("Hina Aslam (EMP-0042): Sick days next to weekends"),
    ).toBeInTheDocument();
    expect(screen.getByText("4 of 5 sick days were next to a weekend (80%).")).toBeInTheDocument();
    expect(screen.getByText("Advisory")).toBeInTheDocument();
  });

  it("hides the anomalies panel when the school has the feature off", async () => {
    fetchHrAnomalies.mockRejectedValue(moduleDisabled("/hr-anomalies"));
    runHrReport.mockResolvedValue(registerAnswer);
    await renderHrReports();

    await screen.findByRole("table");
    await waitFor(() => {
      expect(fetchHrAnomalies).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByText("Patterns worth a look")).not.toBeInTheDocument();
    });
  });

  it("re-reads anomalies for a campus only when the report runs, not when the form changes", async () => {
    runHrReport.mockResolvedValue(registerAnswer);
    const user = await renderHrReports();
    await screen.findByRole("table");
    await waitFor(() => {
      expect(fetchHrAnomalies).toHaveBeenCalledWith({});
    });

    await user.click(screen.getByRole("combobox", { name: "Campus" }));
    await user.click(await screen.findByRole("option", { name: "Main campus" }));
    expect(fetchHrAnomalies).not.toHaveBeenCalledWith({ campusId: HR_CAMPUS_ID });

    await user.click(screen.getByRole("button", { name: "Run report" }));
    await waitFor(() => {
      expect(fetchHrAnomalies).toHaveBeenCalledWith({ campusId: HR_CAMPUS_ID });
    });
  });

  it("says which anomaly rules were not checked", async () => {
    fetchHrAnomalies.mockResolvedValue(
      hrAnomalies({
        anomalies: [],
        rules: [
          // What `anomalies.SICK_TYPES_UNSET` says: the only rule the server switches off.
          {
            rule: "adjacent_weekend_sick",
            enabled: false,
            reason:
              "No sick leave types are set (anomaly_rules.sick_leave_type_ids), so this rule is off.",
          },
          { rule: "pre_holiday_cluster", enabled: true, reason: null },
          { rule: "lateness_outlier", enabled: true, reason: null },
        ],
      }),
    );
    await renderHrReports();

    expect(await screen.findByText("Nothing stands out in this period.")).toBeInTheDocument();
    expect(screen.getByText("Not checked: Sick days next to weekends.")).toBeInTheDocument();
  });
});
