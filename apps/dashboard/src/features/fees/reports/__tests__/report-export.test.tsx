import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import type { FinanceReportKind } from "@/services";
import { STUDENT_ID } from "@/services/modules/finance-reports/__tests__/finance-reports-fixtures";
import { renderWithProviders } from "@/test-utils";

import { FinanceReportExport } from "../report-export";
import { exportReport, fetchJob, JOB_ID, reportJob } from "./reports-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportsServicesMock: () => unknown }>("./reports-services-mock")
    .reportsServicesMock(),
);

describe("the export of a finance report", () => {
  it.each<[FinanceReportKind, string]>([
    ["collection", "Collection, October 1st, 2026 to October 31st, 2026 (CSV)"],
    ["budget-variance", "Budget variance, October 31st, 2026 (CSV)"],
    ["student-ledger", "Student statement (CSV)"],
  ])("of kind %s is called by its name and the dates it uses", async (kind, label) => {
    exportReport.mockResolvedValue({ jobId: JOB_ID });
    fetchJob.mockResolvedValue(reportJob("failed"));
    renderWithProviders(
      <FinanceReportExport
        query={{ kind, dateFrom: "2026-10-01", dateTo: "2026-10-31", studentId: STUDENT_ID }}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Export CSV" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(`The export of ${label} failed.`);
    });
  });
});
