import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CAMPUSES, stubAssetReads } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type InventoryReportRun } from "@/services";
import { ASSET_REGISTER_ROW } from "@/services/modules/inventory/inventory-reports/__tests__/inventory-reports-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { ReportsHome } from "../reports-home";

/** What the reports screen's tests share. Each test file mocks `@/services` itself. */

const VIEW: PermissionKey = "inventory.report.view";
export const EXPORT: PermissionKey = "inventory.report.export";
/** The keys behind the filters' own lists. */
export const LOOKUPS: PermissionKey[] = [
  "school.campus.view",
  "inventory.asset-category.view",
  "staff.staff.view",
  "school.settings.view",
];

export { CAMPUSES };
export const CATEGORY_ID = "9e8d7c6b-5a49-4382-8716-0f1e2d3c4b5a";
export const JOB_ID = "10b10b10-0000-4000-8000-000000000001";

export const reports = jest.mocked(Services.inventoryReports);
export const fetchJob = jest.mocked(Services.jobs.fetchJob);

/** The register with one asset. Its totals are not the row's sum: the screen shows the server's. */
export const REGISTER_RUN: InventoryReportRun = {
  kind: "asset-register",
  rows: [ASSET_REGISTER_ROW],
  totals: { purchase_cost: "1234500.00", value: "1200000.00" },
};

/** The 422 a report over the inline ceiling answers with. */
export function tooLarge() {
  return new ApiError({
    status: 422,
    code: "domain_rule_violation",
    message: "This report is too large to return inline. Export it with the same filters.",
    url: "/inventory/reports/asset-register",
    meta: { row_limit: 1000 },
  });
}

/** Opens `url` for a viewer with `inventory.report.view` plus `keys`, once their user is known. */
export async function renderReports(url: string, ...keys: PermissionKey[]) {
  setUrl(url);
  stubAssetReads([VIEW, ...keys]);
  jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValue({
    items: [
      {
        id: CATEGORY_ID,
        name: "Electronics",
        parent_id: null,
        depreciation_rate: null,
        created_at: "2026-12-01T09:00:00Z",
        updated_at: "2026-12-01T09:00:00Z",
      },
    ],
    isTruncated: false,
  });
  renderWithProviders(
    <>
      <UserLoaded />
      <ReportsHome />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}
