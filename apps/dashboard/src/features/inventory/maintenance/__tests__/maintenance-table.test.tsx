import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { VIEWER } from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import {
  ASSET_ID,
  CAMPUS_ID,
  MAINTENANCE_ID,
  maintenanceRecord,
  onePage,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  SUPPLIER_ID,
  supplierRecord,
} from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { lastArg, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { MaintenanceTable } from "../maintenance-table";
import { MaintenanceToolbar } from "../maintenance-toolbar";
import { KEEPER, stubMaintenanceReads } from "./maintenance-support";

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

const maintenance = jest.mocked(Services.assetMaintenance);
const TAG = "AST-2026-00001";

/** `stub` changes the reads before the first request goes out. */
function renderScreen(permissions: PermissionKey[] = KEEPER, stub?: () => void) {
  stubMaintenanceReads(
    permissions,
    maintenanceRecord({ expense_id: "expense", expense_status: "submitted" }),
  );
  stub?.();
  renderWithProviders(
    <>
      <MaintenanceToolbar />
      <MaintenanceTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/maintenance");
});

describe("maintenance list", () => {
  it("shows the work, what was reported, its cost and what finance did with it", async () => {
    renderScreen();

    expect(await screen.findByRole("link", { name: TAG })).toHaveAttribute(
      "href",
      `/inventory/maintenance/${MAINTENANCE_ID}`,
    );
    const row = rowOf(TAG);
    for (const text of [
      "Repair",
      "Completed",
      "Cracked screen",
      "4,500.00",
      "Waiting for finance",
    ]) {
      expect(row.getByText(text)).toBeInTheDocument();
    }
  });

  it("asks the API for the view the URL holds", async () => {
    setUrl(
      `/inventory/maintenance?status=in_progress&type=repair&asset=${ASSET_ID}` +
        `&campus=${CAMPUS_ID}&supplier=${SUPPLIER_ID}&due_before=2027-01-31&sort=next_due_on&search=dell`,
    );
    renderScreen();
    await screen.findByRole("link", { name: TAG });

    expect(lastArg(maintenance.fetchMaintenancePage)).toEqual({
      page: 1,
      pageSize: 10,
      ordering: "next_due_on",
      search: "dell",
      status: "in_progress",
      maintenanceType: "repair",
      assetId: ASSET_ID,
      campusId: CAMPUS_ID,
      supplierId: SUPPLIER_ID,
      nextDueBefore: "2027-01-31",
    });
    // A shared link has only the asset's id; its rows name it.
    expect(screen.getByText(`${TAG} Dell Latitude`)).toBeInTheDocument();
  });

  it("keeps the filters in the URL", async () => {
    const user = renderScreen();
    await screen.findByRole("combobox", { name: "Supplier" });
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "Scheduled");
    await pick(user, "Type", "Service");
    await pick(user, "Supplier", "Paper World");
    fireEvent.change(screen.getByLabelText("Next due before"), {
      target: { value: "2027-01-31" },
    });
    await user.click(screen.getByRole("button", { name: "Choose an asset" }));
    await user.click(await screen.findByRole("button", { name: /Dell Latitude/ }));

    expect(urlParam("status")).toBe("scheduled");
    expect(urlParam("type")).toBe("service");
    expect(urlParam("supplier")).toBe(SUPPLIER_ID);
    expect(urlParam("due_before")).toBe("2027-01-31");
    expect(urlParam("asset")).toBe(ASSET_ID);

    await pick(user, "Status", "All statuses");
    await pick(user, "Type", "All types");
    expect(urlParam("status")).toBeNull();
    expect(urlParam("type")).toBeNull();
  });

  it("says so when the supplier filter lists only some of them", async () => {
    renderScreen(KEEPER, () => {
      jest.mocked(Services.suppliers.fetchAllSuppliers).mockResolvedValue({
        items: [supplierRecord()],
        isTruncated: true,
      });
    });

    expect(await screen.findByText("Only the first 1 suppliers are listed.")).toBeInTheDocument();
  });

  it("explains the filters a viewer cannot use", async () => {
    renderScreen(["inventory.maintenance.view"]);
    await screen.findByText(USER_LOADED);

    for (const text of [
      "You do not have access to suppliers.",
      "You do not have access to campuses.",
      "You do not have access to the asset register.",
    ]) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });

  it("tells an empty list from one with no match", async () => {
    const user = renderScreen(KEEPER, () => {
      maintenance.fetchMaintenancePage.mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("No maintenance yet")).toBeInTheDocument();

    await pick(user, "Status", "Canceled");
    expect(await screen.findByText("No matching maintenance")).toBeInTheDocument();
  });

  it("offers a retry when the list fails to load", async () => {
    const user = renderScreen(KEEPER, () => {
      maintenance.fetchMaintenancePage.mockRejectedValueOnce(new Error("offline"));
    });
    expect(
      await screen.findByText("The maintenance records could not be loaded."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: TAG })).toBeInTheDocument();
  });

  it("offers scheduling to the create key only", async () => {
    const user = renderScreen();
    await screen.findByText(USER_LOADED);
    await user.click(screen.getByRole("button", { name: "Schedule maintenance" }));
    expect(await screen.findByRole("dialog", { name: "Schedule maintenance" })).toBeInTheDocument();
  });

  it("offers no scheduling without it", async () => {
    renderScreen([...VIEWER, "inventory.maintenance.view"]);
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: "Schedule maintenance" })).not.toBeInTheDocument();
  });
});
