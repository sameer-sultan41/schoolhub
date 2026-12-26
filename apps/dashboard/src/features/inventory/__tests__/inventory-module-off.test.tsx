import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import type { ReactElement } from "react";

import { AssetPage } from "@/features/inventory/assets/asset-page";
import { AssetsTable } from "@/features/inventory/assets/assets-table";
import { stubAssetReads } from "@/features/inventory/assets/__tests__/assets-support";
import { CategoriesScreen } from "@/features/inventory/categories/categories-screen";
import { MaintenancePage } from "@/features/inventory/maintenance/maintenance-page";
import { MaintenanceTable } from "@/features/inventory/maintenance/maintenance-table";
import { MyItems } from "@/features/inventory/my-items/my-items";
import { PurchaseOrderPage } from "@/features/inventory/purchase-orders/purchase-order-page";
import { PurchaseOrdersTable } from "@/features/inventory/purchase-orders/purchase-orders-table";
import { ReportsHome } from "@/features/inventory/reports/reports-home";
import { AdjustmentsTable } from "@/features/inventory/stock-adjustments/adjustments-table";
import { AuditPage } from "@/features/inventory/stock-audits/audit-page";
import { AuditsTable } from "@/features/inventory/stock-audits/audits-table";
import { MyRequestsTable } from "@/features/inventory/stock-requests/my-requests-table";
import { RequestsTable } from "@/features/inventory/stock-requests/requests-table";
import { StockItemPage } from "@/features/inventory/stock/stock-item-page";
import { StockTable } from "@/features/inventory/stock/stock-table";
import { Services } from "@/services";
import { ASSET_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { renderWithProviders, setUrl } from "@/test-utils";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

/** The reads that belong to other modules, which stay on. */
const OTHER_MODULES = [
  "auth",
  "dashboard",
  "expenseCategories",
  "files",
  "jobs",
  "rooms",
  "schoolSettings",
  "staff",
];

/** The lists that filters read. They answer, so only the screen's own list can say what is wrong. */
const FILTER_LISTS = ["assetCategories", "suppliers"];

const VIEWER: PermissionKey[] = [
  "inventory.asset.view",
  "inventory.asset-category.view",
  "inventory.custody.view",
  "inventory.maintenance.view",
  "inventory.purchase-order.view",
  "inventory.purchase-order.approve",
  "inventory.report.view",
  "inventory.stock-adjustment.view",
  "inventory.stock-audit.view",
  "inventory.stock-item.view",
  "inventory.stock-request.view",
  "inventory.stock-request.fulfil",
  "inventory.supplier.view",
  "school.campus.view",
];

function turnModuleOff(answering: string[]) {
  const domains = Services as unknown as Record<string, Record<string, jest.Mock>>;
  for (const [name, functions] of Object.entries(domains)) {
    if (OTHER_MODULES.includes(name) || answering.includes(name)) continue;
    for (const read of Object.values(functions)) {
      read.mockRejectedValue(
        new ApiError({
          code: "module_disabled",
          message: "This module is not enabled for your school.",
          status: 403,
          url: "/inventory",
        }),
      );
    }
  }
}

const SCREENS: [string, ReactElement][] = [
  ["assets", <AssetsTable key="assets" />],
  ["an asset", <AssetPage key="asset" assetId={ASSET_ID} />],
  ["maintenance", <MaintenanceTable key="maintenance" />],
  ["a maintenance record", <MaintenancePage key="maintenance-record" recordId={ASSET_ID} />],
  ["stock", <StockTable key="stock" />],
  ["a stock item", <StockItemPage key="stock-item" itemId={ASSET_ID} />],
  ["requests", <RequestsTable key="requests" />],
  ["my requests", <MyRequestsTable key="my-requests" />],
  ["my items", <MyItems key="my-items" />],
  ["adjustments", <AdjustmentsTable key="adjustments" />],
  ["stock counts", <AuditsTable key="audits" />],
  ["a stock count", <AuditPage key="audit" auditId={ASSET_ID} />],
  ["purchase orders", <PurchaseOrdersTable key="orders" />],
  ["approvals", <PurchaseOrdersTable key="approvals" isApprovalQueue />],
  ["a purchase order", <PurchaseOrderPage key="order" orderId={ASSET_ID} />],
  ["reports", <ReportsHome key="reports" />],
];

async function expectModuleOff(view: ReactElement, answering: string[]) {
  setUrl("/inventory");
  stubAssetReads(VIEWER);
  turnModuleOff(answering);
  renderWithProviders(view);

  // A page of several lists says so for each.
  const messages = await screen.findAllByText("This feature is not enabled for your school.");
  expect(messages.length).toBeGreaterThan(0);
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
}

it.each(SCREENS)("says that the module is off: %s", async (_name, view) => {
  await expectModuleOff(view, FILTER_LISTS);
});

it("says that the module is off: asset categories", async () => {
  await expectModuleOff(<CategoriesScreen />, []);
});
