import { screen, waitFor, within } from "@testing-library/react";

import { Services } from "@/services";
import {
  HR_STAFF_ID,
  staffHistoryRow,
} from "@/services/modules/hr-reports/__tests__/hr-reports-fixtures";
import { mocked } from "@/test-fixtures/list-screen";

import { renderHrReports, runHrReport, stubHrReportServices } from "./hr-reports-test-support";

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

const fetchStaffPage = mocked(Services.staff.fetchStaffPage);
const fetchStaffById = mocked(Services.staff.fetchStaffById);

const RANGE = "from=2026-11-01&to=2026-11-30";
const PICKED_ID = "a1111111-aaaa-4bbb-8ccc-000000000002";

// Typed from fetchStaffById so the fixture tracks what it returns.
function staffDetail(): Awaited<ReturnType<typeof Services.staff.fetchStaffById>> {
  return {
    id: HR_STAFF_ID,
    user_id: null,
    employee_number: "EMP-0042",
    first_name: "Hina",
    last_name: "Aslam",
    gender: "female",
    date_of_birth: "1990-04-29",
    photo_file_id: null,
    photo_url: null,
    staff_type: "teaching",
    campus_id: "c-1",
    department_id: null,
    designation_id: null,
    designation_name: null,
    reports_to_staff_id: null,
    employment_type: "full_time",
    employment_status: "active",
    joining_date: "2024-08-01",
    email: null,
    phone: "+92-300-1234567",
    national_id: null,
    public_bio: null,
    address: null,
    sensitive_fields_visible: true,
    login_email: null,
    can_reset_mfa: false,
  };
}

describe("HR staff history report", () => {
  it("names the linked staff member and shows their history", async () => {
    stubHrReportServices(`/hr/reports/staff-history?${RANGE}&staff=${HR_STAFF_ID}`);
    fetchStaffById.mockResolvedValue(staffDetail());
    runHrReport.mockResolvedValue({ kind: "staff-history", rows: [staffHistoryRow()] });
    await renderHrReports("staff-history");

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Joined")).toBeInTheDocument();
    expect(within(table).getByText("Employee number EMP-0042")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Remove Hina Aslam" })).toBeInTheDocument();
    expect(fetchStaffById).toHaveBeenCalledWith(HR_STAFF_ID);
    expect(runHrReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "staff-history", staffId: HR_STAFF_ID }),
    );
  });

  it("puts the picked staff member in the link without fetching their record", async () => {
    stubHrReportServices(`/hr/reports/staff-history?${RANGE}`);
    fetchStaffPage.mockResolvedValue({
      items: [
        {
          id: PICKED_ID,
          first_name: "Sadia",
          last_name: "Noor",
          designation_name: "Teacher",
          department_name: null,
          campus_name: "Main campus",
          staff_type: "teaching",
          employment_status: "active",
          updated_at: "2026-11-01T00:00:00Z",
          photo_url: null,
        },
      ],
      pagination: { page: 1, page_size: 20, total_count: 1, total_pages: 1 },
    });
    runHrReport.mockResolvedValue({ kind: "staff-history", rows: [] });
    const user = await renderHrReports("staff-history");
    expect(runHrReport).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Choose staff member" }));
    await user.click(await screen.findByRole("button", { name: /Sadia Noor/ }));

    expect(await screen.findByRole("button", { name: "Remove Sadia Noor" })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("staff")).toBe(PICKED_ID);
    expect(fetchStaffById).not.toHaveBeenCalled();
  });

  it("clears the staff member from the link when the chip is removed", async () => {
    stubHrReportServices(`/hr/reports/staff-history?${RANGE}&staff=${HR_STAFF_ID}`);
    fetchStaffById.mockResolvedValue(staffDetail());
    runHrReport.mockResolvedValue({ kind: "staff-history", rows: [] });
    const user = await renderHrReports("staff-history");

    await user.click(await screen.findByRole("button", { name: "Remove Hina Aslam" }));

    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).has("staff")).toBe(false);
    });
    expect(screen.queryByRole("button", { name: "Remove Hina Aslam" })).not.toBeInTheDocument();
  });

  it("says when the staff search fails", async () => {
    stubHrReportServices(`/hr/reports/staff-history?${RANGE}`);
    fetchStaffPage.mockRejectedValue(new Error("network"));
    const user = await renderHrReports("staff-history");

    await user.click(screen.getByRole("button", { name: "Choose staff member" }));

    expect(await screen.findByText("We couldn't search staff.")).toBeInTheDocument();
  });
});
