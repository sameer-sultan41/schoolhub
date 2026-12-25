import { screen, waitFor, within } from "@testing-library/react";

import type { createNavigationMock } from "@/test-utils";
import type { HrReportKind, InlineHrReport } from "@/services";
import {
  absenceCalendarRow,
  HR_CAMPUS_ID,
  HR_LEAVE_TYPE_ID,
  attendanceExceptionRow,
  leaveBalanceRow,
  leaveRegisterRow,
  lopReportRow,
} from "@/services/modules/hr-reports/__tests__/hr-reports-fixtures";

import {
  asUser,
  renderHrReports,
  runHrReport,
  stubHrReportServices,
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

/** The file's navigation mock, typed as built: its router methods are plain `jest.fn`s. */
function mockedRouter() {
  const navigation = jest.requireMock<ReturnType<typeof createNavigationMock>>("next/navigation");
  return navigation.useRouter();
}

const RANGE = "from=2026-11-01&to=2026-11-30";

const KIND_CASES: [HrReportKind, InlineHrReport, string[]][] = [
  [
    "leave-balance",
    { kind: "leave-balance", rows: [leaveBalanceRow({ overdrawn: true })] },
    ["Annual", "Overdrawn"],
  ],
  ["absence-calendar", { kind: "absence-calendar", rows: [absenceCalendarRow()] }, ["Annual"]],
  [
    "attendance-exceptions",
    { kind: "attendance-exceptions", rows: [attendanceExceptionRow()] },
    ["Late"],
  ],
  ["lop", { kind: "lop", rows: [lopReportRow()] }, ["Hina Aslam", "EMP-0042"]],
];

describe("HR report kinds", () => {
  it.each(KIND_CASES)("shows the %s report in its own columns", async (kind, answer, cells) => {
    stubHrReportServices(`/hr/reports/${kind}?${RANGE}`);
    runHrReport.mockResolvedValue(answer);
    await renderHrReports(kind);

    const table = await screen.findByRole("table");
    for (const cell of cells) expect(within(table).getByText(cell)).toBeInTheDocument();
    expect(runHrReport).toHaveBeenCalledWith(expect.objectContaining({ kind }));
  });

  it("keeps the range when another report's tab opens, and drops the rest", async () => {
    stubHrReportServices(
      `/hr/reports/leave-register?${RANGE}&leave_type=${HR_LEAVE_TYPE_ID}&page=3`,
    );
    runHrReport.mockResolvedValue({ kind: "leave-register", rows: [leaveRegisterRow()] });
    const user = await renderHrReports();

    await user.click(screen.getByRole("tab", { name: "Leave balances" }));

    expect(mockedRouter().push).toHaveBeenCalledWith(`/hr/reports/leave-balance?${RANGE}`);
  });

  it("keeps the organisation filters but not the range when the staff history opens", async () => {
    stubHrReportServices(`/hr/reports/leave-register?${RANGE}&campus=${HR_CAMPUS_ID}`);
    asUser("hr.staff-history.view", "staff.staff.view");
    runHrReport.mockResolvedValue({ kind: "leave-register", rows: [leaveRegisterRow()] });
    const user = await renderHrReports();

    await user.click(screen.getByRole("tab", { name: "Staff history" }));

    expect(mockedRouter().push).toHaveBeenCalledWith(
      `/hr/reports/staff-history?campus=${HR_CAMPUS_ID}`,
    );
  });

  it.each([
    ["neither key", [], false],
    ["hr.staff-history.view alone", ["hr.staff-history.view"], false],
    ["staff.staff.view alone", ["staff.staff.view"], false],
    ["both keys", ["hr.staff-history.view", "staff.staff.view"], true],
  ] as const)("offers the staff history tab to a viewer with %s", async (_label, keys, shown) => {
    stubHrReportServices(`/hr/reports/leave-register?${RANGE}`);
    asUser(...keys);
    runHrReport.mockResolvedValue({ kind: "leave-register", rows: [leaveRegisterRow()] });
    await renderHrReports();

    expect(screen.getByRole("tab", { name: "Leave register" })).toBeInTheDocument();
    expect(screen.queryAllByRole("tab", { name: "Staff history" })).toHaveLength(shown ? 1 : 0);
  });

  it("runs the same report again when Run is pressed on it", async () => {
    stubHrReportServices(`/hr/reports/leave-register?${RANGE}`);
    runHrReport.mockResolvedValue({ kind: "leave-register", rows: [leaveRegisterRow()] });
    const user = await renderHrReports();
    await screen.findByRole("table");
    expect(runHrReport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Run report" }));

    await waitFor(() => {
      expect(runHrReport).toHaveBeenCalledTimes(2);
    });
  });
});
