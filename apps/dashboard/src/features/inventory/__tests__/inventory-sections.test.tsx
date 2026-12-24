import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { filterMenuByAccess } from "@/app/(app)/shell/menu-access";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { MENU_SIDEBAR } from "@/config/menu-config";
import { Services } from "@/services";
import { buildUser, renderWithProviders } from "@/test-utils";

import { INVENTORY_SECTIONS } from "../inventory-sections";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  usePathname: () => "/inventory/suppliers",
}));

jest.mock("@/services", () => ({
  Services: { auth: { fetchCurrentUser: jest.fn() } },
}));

const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

/** The view keys each default role holds (`inventory_assets/permissions.py`). */
const STORE_KEEPER: PermissionKey[] = [
  "inventory.custody.view",
  "inventory.asset.view",
  "inventory.maintenance.view",
  "inventory.stock-item.view",
  "inventory.supplier.view",
  "inventory.purchase-order.view",
  "inventory.asset-category.view",
  "inventory.report.view",
  "inventory.insight.view",
  "inventory.setting.view",
  "inventory.stock-request.view",
  "inventory.stock-request.fulfil",
  "inventory.stock-adjustment.view",
  "inventory.stock-audit.view",
];
/** The owner approves stock changes and orders, and does not see the asset register. */
const SCHOOL_OWNER: PermissionKey[] = [
  "inventory.custody.view",
  "inventory.stock-item.view",
  "inventory.stock-request.view",
  "inventory.stock-adjustment.view",
  "inventory.purchase-order.view",
  "inventory.purchase-order.approve",
  "inventory.report.view",
];
const LIBRARIAN: PermissionKey[] = [
  "inventory.custody.view",
  "inventory.supplier.view",
  "inventory.stock-request.view",
];
/** Holds the reports, not the insights. */
const IT_ADMIN: PermissionKey[] = [
  "inventory.custody.view",
  "inventory.asset.view",
  "inventory.asset-category.view",
  "inventory.stock-request.view",
  "inventory.report.view",
];
const TEACHER: PermissionKey[] = [
  "inventory.custody.view",
  "inventory.custody.report-fault",
  "inventory.stock-request.view",
  "inventory.stock-request.create",
];
/** Decides requests and issues none. */
const REQUEST_APPROVER: PermissionKey[] = ["inventory.stock-request.approve"];
/** An inventory key that opens no section. */
const NO_SECTION: PermissionKey[] = ["inventory.stock-request.create"];

function sidebarTitles(permissions: PermissionKey[]) {
  const group = filterMenuByAccess(MENU_SIDEBAR, buildUser(permissions)).find(
    (item) => item.title === "Inventory",
  );
  return group?.children?.map((child) => child.title);
}

function renderShell(permissions: PermissionKey[]) {
  mockFetchCurrentUser.mockResolvedValue(buildUser(permissions));
  renderWithProviders(
    <>
      <ModuleSectionNav sections={INVENTORY_SECTIONS} namespace="inventory" />
      <ModuleLanding sections={INVENTORY_SECTIONS} />
    </>,
  );
}

describe("inventory sections hide what the user cannot open", () => {
  beforeEach(() => {
    mockReplace.mockReset();
  });

  it.each([
    [
      "a store keeper",
      STORE_KEEPER,
      [
        "Assets",
        "Maintenance",
        "Stock",
        "Requests",
        "Adjustments",
        "Stock counts",
        "Suppliers",
        "Purchase orders",
        "Asset categories",
        "Reports",
        "Insights",
        "Settings",
        "My items",
        "My requests",
      ],
    ],
    [
      "a school owner",
      SCHOOL_OWNER,
      [
        "Stock",
        "Adjustments",
        "Purchase orders",
        "Approvals",
        "Reports",
        "My items",
        "My requests",
      ],
    ],
    ["a librarian", LIBRARIAN, ["Suppliers", "My items", "My requests"]],
    [
      "an IT admin",
      IT_ADMIN,
      ["Assets", "Asset categories", "Reports", "My items", "My requests"],
    ],
    ["a teacher", TEACHER, ["My items", "My requests"]],
    ["an approver of requests", REQUEST_APPROVER, ["Requests"]],
  ])("shows %s the same sections in the tabs and the sidebar", async (_role, keys, titles) => {
    renderShell(keys);

    const links = await screen.findAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(titles);
    expect(sidebarTitles(keys)).toEqual(titles);
  });

  it("lands a librarian on Suppliers, not on the register they cannot open", async () => {
    renderShell(LIBRARIAN);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/inventory/suppliers");
    });
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("lands a teacher on My items", async () => {
    renderShell(TEACHER);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/inventory/my-items");
    });
  });

  it("gives no sidebar entry, no tabs and the no-permission message without a section", async () => {
    renderShell(NO_SECTION);

    expect(await screen.findByText("You do not have permission to do that.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(sidebarTitles(NO_SECTION)).toBeUndefined();
  });
});
