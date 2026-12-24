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
  "inventory.asset.view",
  "inventory.supplier.view",
  "inventory.asset-category.view",
  "inventory.setting.view",
];
const LIBRARIAN: PermissionKey[] = ["inventory.supplier.view"];
const IT_ADMIN: PermissionKey[] = ["inventory.asset.view", "inventory.asset-category.view"];
/** A teacher holds inventory keys, but none that opens a section. */
const TEACHER: PermissionKey[] = ["inventory.stock-request.view", "inventory.stock-request.create"];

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
    ["a store keeper", STORE_KEEPER, ["Assets", "Suppliers", "Asset categories", "Settings"]],
    ["a librarian", LIBRARIAN, ["Suppliers"]],
    ["an IT admin", IT_ADMIN, ["Assets", "Asset categories"]],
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

  it("gives a teacher no sidebar entry, no tabs and the no-permission message", async () => {
    renderShell(TEACHER);

    expect(await screen.findByText("You do not have permission to do that.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(sidebarTitles(TEACHER)).toBeUndefined();
  });
});
