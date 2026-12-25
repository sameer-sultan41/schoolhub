import {
  defaultLopRange,
  hrAnomalyEvidence,
  hrReportFilename,
  hrReportProblem,
  hrRowsOfKind,
  inclusiveDays,
  isHrReportKind,
  isSameHrReport,
  toHrReportQuery,
  toHrReportView,
  toLopSummaryQuery,
} from "../hr-reports-helper";
import type { HrReportFormValues } from "../hr-reports-type";
import {
  HR_CAMPUS_ID,
  HR_LEAVE_TYPE_ID,
  HR_STAFF_ID,
  leaveRegisterRow,
  lopReportRow,
  weekendAnomaly,
} from "./hr-reports-fixtures";

const TODAY = "2026-12-21";

function form(overrides: Partial<HrReportFormValues> = {}): HrReportFormValues {
  return {
    from: "",
    to: "",
    campusId: "",
    departmentId: "",
    designationId: "",
    leaveTypeId: "",
    staffId: "",
    view: "daily",
    ...overrides,
  };
}

describe("hr-reports-helper", () => {
  it("knows the six kinds and nothing else", () => {
    expect(isHrReportKind("lop")).toBe(true);
    expect(isHrReportKind("defaulters")).toBe(false);
  });

  it("counts both ends of a range, as the serializer does", () => {
    expect(inclusiveDays("2026-12-01", "2026-12-01")).toBe(1);
    expect(inclusiveDays("2026-01-01", "2026-12-31")).toBe(365);
  });

  it("defaults a blank range to the last 30 days, today included", () => {
    expect(toHrReportQuery("leave-register", form(), TODAY)).toMatchObject({
      startDate: "2026-11-22",
      endDate: TODAY,
    });
  });

  it("keeps only the filters the kind takes", () => {
    const values = form({
      campusId: HR_CAMPUS_ID,
      leaveTypeId: HR_LEAVE_TYPE_ID,
      staffId: HR_STAFF_ID,
      view: "weekly",
    });

    expect(toHrReportQuery("attendance-exceptions", values, TODAY)).toEqual({
      kind: "attendance-exceptions",
      startDate: "2026-11-22",
      endDate: TODAY,
      campusId: HR_CAMPUS_ID,
      departmentId: undefined,
      designationId: undefined,
      leaveTypeId: undefined,
      staffId: undefined,
      view: undefined,
    });
    expect(toHrReportQuery("absence-calendar", values, TODAY)).toMatchObject({
      leaveTypeId: HR_LEAVE_TYPE_ID,
      view: "weekly",
    });
  });

  it("refuses a range past the kind's limit: 366 days, or 62 for LOP", () => {
    const year = form({ from: "2026-01-01", to: "2027-01-01" });
    const lopRange = form({ from: "2026-10-01", to: "2026-12-02" });

    expect(hrReportProblem("leave-register", year, TODAY)).toBeNull();
    expect(hrReportProblem("lop", lopRange, TODAY)).toBe("rangeTooLong");
    expect(
      hrReportProblem("leave-register", form({ from: "2026-01-01", to: "2027-01-02" }), TODAY),
    ).toBe("rangeTooLong");
    expect(toHrReportQuery("lop", lopRange, TODAY)).toBeNull();
  });

  it("refuses a range that ends before it starts", () => {
    expect(hrReportProblem("lop", form({ from: "2026-12-10", to: "2026-12-01" }), TODAY)).toBe(
      "rangeOrder",
    );
  });

  it("needs a person for a staff history, whose range is optional but whole", () => {
    expect(hrReportProblem("staff-history", form(), TODAY)).toBe("staffMissing");
    expect(toHrReportQuery("staff-history", form({ staffId: HR_STAFF_ID }), TODAY)).toMatchObject({
      kind: "staff-history",
      staffId: HR_STAFF_ID,
      startDate: undefined,
      endDate: undefined,
    });
    expect(
      hrReportProblem("staff-history", form({ staffId: HR_STAFF_ID, from: "2026-01-01" }), TODAY),
    ).toBe("rangeIncomplete");
  });

  it("leaves the hidden organisation filters out of a staff history", () => {
    const values = form({
      staffId: HR_STAFF_ID,
      campusId: HR_CAMPUS_ID,
      departmentId: "dept-1",
      designationId: "designation-1",
    });

    expect(toHrReportQuery("staff-history", values, TODAY)).toMatchObject({
      staffId: HR_STAFF_ID,
      campusId: undefined,
      departmentId: undefined,
      designationId: undefined,
    });
    expect(toHrReportQuery("leave-register", values, TODAY)).toMatchObject({
      campusId: HR_CAMPUS_ID,
      departmentId: "dept-1",
      designationId: "designation-1",
    });
  });

  it("falls back to the daily view for an unknown value", () => {
    expect(toHrReportView("weekly")).toBe("weekly");
    expect(toHrReportView("monthly")).toBe("daily");
  });

  it("tells a re-run of the same report from a different one", () => {
    const a = toHrReportQuery("lop", form(), TODAY);
    const b = toHrReportQuery("lop", form(), TODAY);
    const c = toHrReportQuery("leave-balance", form(), TODAY);
    if (!a || !b || !c) throw new Error("expected runnable reports");

    expect(isSameHrReport(a, b)).toBe(true);
    expect(isSameHrReport(a, c)).toBe(false);
  });

  it("narrows rows on their kind", () => {
    expect(hrRowsOfKind([leaveRegisterRow(), lopReportRow()], "lop")).toEqual([lopReportRow()]);
  });

  it("names the file after the kind and its start date, when it has one", () => {
    expect(hrReportFilename({ kind: "lop", startDate: "2026-12-01" }, "xlsx")).toBe(
      "hr-report-lop-2026-12-01.xlsx",
    );
    expect(hrReportFilename({ kind: "staff-history", staffId: HR_STAFF_ID }, "csv")).toBe(
      "hr-report-staff-history.csv",
    );
  });

  it("defaults the LOP range to this month and refuses over 62 days", () => {
    expect(defaultLopRange(TODAY)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(toLopSummaryQuery({ from: "", to: "", campusId: HR_CAMPUS_ID }, TODAY)).toEqual({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      campusId: HR_CAMPUS_ID,
    });
    expect(
      toLopSummaryQuery({ from: "2026-10-01", to: "2026-12-02", campusId: "" }, TODAY),
    ).toBeNull();
  });
  it("reads each anomaly rule's evidence into named figures", () => {
    expect(hrAnomalyEvidence(weekendAnomaly())).toEqual({
      rule: "adjacent_weekend_sick",
      sickDays: 5,
      adjacentDays: 4,
      share: 0.8,
      dates: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"],
    });
    expect(
      hrAnomalyEvidence(
        weekendAnomaly({
          rule: "pre_holiday_cluster",
          evidence: {
            starts: 2,
            leave: [{ start_date: "2026-12-24", holiday: "Labour Day" }, { start_date: 7 }, null],
          },
        }),
      ),
    ).toEqual({
      rule: "pre_holiday_cluster",
      starts: 2,
      leave: [{ startDate: "2026-12-24", holiday: "Labour Day" }],
    });
    expect(
      hrAnomalyEvidence(
        weekendAnomaly({
          rule: "lateness_outlier",
          evidence: { late_marks: 9, mean_late_minutes: 22.5, above_department_norm: true },
        }),
      ),
    ).toEqual({ rule: "lateness_outlier", lateMarks: 9, meanLateMinutes: 22.5 });
  });

  it("reads missing anomaly figures as zero and missing dates as none", () => {
    expect(hrAnomalyEvidence(weekendAnomaly({ evidence: {} }))).toEqual({
      rule: "adjacent_weekend_sick",
      sickDays: 0,
      adjacentDays: 0,
      share: 0,
      dates: [],
    });
  });
});
