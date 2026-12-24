import { expect, test } from "@/fixtures";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildAssetCategory,
  buildInventorySettings,
  buildSupplier,
  emptyInventorySetupRequests,
  inventoryForbiddenModule,
  inventorySetupModule,
} from "@/mocks";

/**
 * The inventory set-up screens — suppliers, asset categories and settings — against a stubbed API.
 *
 * What this proves is the dashboard's half: the right request goes out and the answer reaches the
 * user. Who the API really refuses, and which tiers it accepts, is the API's own suite's job
 * (`apps/api/apps/inventory_assets/`); the stub returns whatever it was told to.
 */

const PRINCIPAL = { id: uuid(), name: "Principal" };
const OWNER = { id: uuid(), name: "School Owner" };

test.describe("inventory set-up", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "inventory.supplier.view",
        "inventory.supplier.create",
        "inventory.supplier.update",
        "inventory.asset-category.view",
        "inventory.setting.view",
        "inventory.setting.update",
      ],
    }),
  });

  test("a new supplier with a name in use is refused, then saved under another", async ({
    mockApi,
    signedIn: _signedIn,
    suppliersPage,
  }) => {
    const received = emptyInventorySetupRequests();
    mockApi.use(
      inventorySetupModule({ suppliers: [buildSupplier({ name: "Paper World" })], received }),
    );
    await suppliersPage.goto();
    await expect(suppliersPage.row("Paper World")).toBeVisible();

    await suppliersPage.newSupplierButton.click();
    await suppliersPage.field("Name").fill("Paper World");
    await suppliersPage.tag("Books").check();
    await suppliersPage.saveButton.click();
    await expect(suppliersPage.field("Name")).toHaveAccessibleDescription(
      "A supplier with this name already exists.",
    );
    await expect(suppliersPage.tag("Books")).toBeChecked();

    await suppliersPage.field("Name").fill("City Books");
    await suppliersPage.saveButton.click();

    await expect(suppliersPage.formDialog).toHaveCount(0);
    await expect(suppliersPage.row("City Books")).toBeVisible();
    expect(received.supplierCreates.at(-1)).toEqual({
      name: "City Books",
      contact_person: "",
      phone: "",
      email: "",
      address: "",
      tax_no: "",
      categories: ["books"],
    });
  });

  test("approval tiers are refused while their limits descend, then saved alone", async ({
    mockApi,
    signedIn: _signedIn,
    inventorySettingsPage,
  }) => {
    const received = emptyInventorySetupRequests();
    mockApi.use(
      inventorySetupModule({
        settings: buildInventorySettings({
          po_approval_tiers: [
            { up_to: "50000.00", role_ids: [PRINCIPAL.id] },
            { up_to: null, role_ids: [OWNER.id] },
          ],
        }),
        approverRoles: [PRINCIPAL, OWNER],
        received,
      }),
    );
    await inventorySettingsPage.goto();
    await expect(inventorySettingsPage.tierLimit(1)).toHaveValue("50000.00");
    await expect(inventorySettingsPage.tierLimit(2)).toHaveCount(0);

    await inventorySettingsPage.addTierButton.click();
    await inventorySettingsPage.tierLimit(2).fill("40000");
    await inventorySettingsPage.tierRole(3, "School Owner").check();
    await inventorySettingsPage.saveButton.click();
    await expect(inventorySettingsPage.tierLimit(2)).toHaveAccessibleDescription(
      "This limit must be above the tier before it.",
    );
    expect(received.settingsUpdates).toEqual([]);

    await inventorySettingsPage.tierLimit(2).fill("200000");
    await inventorySettingsPage.saveButton.click();

    await expect(inventorySettingsPage.saveButton).toBeDisabled();
    expect(received.settingsUpdates).toEqual([
      {
        po_approval_tiers: [
          { up_to: "50000.00", role_ids: [PRINCIPAL.id] },
          { up_to: "200000", role_ids: [OWNER.id] },
          { up_to: null, role_ids: [OWNER.id] },
        ],
      },
    ]);
  });

  test("no set-up screen scrolls sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    suppliersPage,
    assetCategoriesPage,
    inventorySettingsPage,
  }) => {
    const furniture = buildAssetCategory({ name: "Furniture" });
    mockApi.use(
      inventorySetupModule({
        suppliers: [buildSupplier()],
        categories: [furniture, buildAssetCategory({ name: "Chairs", parent_id: furniture.id })],
        settings: buildInventorySettings({
          po_approval_tiers: [{ up_to: null, role_ids: [OWNER.id] }],
        }),
        approverRoles: [PRINCIPAL, OWNER],
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });

    const screens = [
      { screen: suppliersPage, loaded: suppliersPage.row("Paper World") },
      { screen: assetCategoriesPage, loaded: assetCategoriesPage.childrenOf("Furniture") },
      { screen: inventorySettingsPage, loaded: inventorySettingsPage.tierRole(1, "School Owner") },
    ];
    for (const { screen, loaded } of screens) {
      await screen.goto();
      await expect(loaded).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${screen.path} is wider than the phone`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe("inventory for a teacher", () => {
  test.use({
    // A teacher's own inventory key opens none of the set-up screens.
    authUser: buildUser({
      permissions: [...SCHOOL_ADMIN_PERMISSIONS, "inventory.stock-request.create"],
    }),
  });

  test("there is no Inventory entry, and its URL says why it is closed", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    dashboardPage,
    suppliersPage,
  }) => {
    mockApi.use(inventoryForbiddenModule());
    await suppliersPage.goto();

    await expect(page.getByText("You do not have permission to do that.")).toBeVisible();
    await expect(suppliersPage.newSupplierButton).toHaveCount(0);
    // The sidebar has loaded this user's menu before the absence is read.
    await expect(dashboardPage.navLink("Staff")).toBeVisible();
    await expect(dashboardPage.navGroup("Inventory")).toHaveCount(0);
  });
});
