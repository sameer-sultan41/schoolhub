import type { PermissionKey } from "@schoolhub/types";

import { LOCALE_COOKIE_NAME } from "@/constants";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { dialogOverflow, pageOverflow } from "@/lib/overflow";
import {
  buildAsset,
  buildAssetMaintenance,
  buildCampus,
  buildPurchaseOrder,
  buildStockItem,
  buildStockRequest,
  buildSupplier,
  inventoryAssetsModule,
  inventoryMaintenanceModule,
  inventoryPurchasingModule,
  inventorySetupModule,
  inventoryStockModule,
  schoolOrganizationModule,
  stockRequestsModule,
} from "@/mocks";

/**
 * The inventory lists on a phone with text that is hard to lay out: one long word, other scripts and
 * emoji, and the whole screen in Urdu. The API is stubbed; that it stores such text is its own
 * suite's job.
 */

const CAMPUS = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const PERMISSIONS: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.campus.view",
  "school.settings.view",
  "inventory.asset.view",
  "inventory.asset.create",
  "inventory.asset-category.view",
  "inventory.maintenance.view",
  "inventory.purchase-order.view",
  "inventory.setting.view",
  "inventory.stock-item.view",
  "inventory.stock-request.view",
  "inventory.stock-request.fulfil",
  "inventory.supplier.view",
];

/** "Lab cupboard" in Urdu and in Arabic; escaped, as an editor reorders right-to-left text. */
const URDU = "\u0644\u06CC\u0628 \u06A9\u06CC \u0627\u0644\u0645\u0627\u0631\u06CC";
const ARABIC = "\u062E\u0632\u0627\u0646\u0629 \u0627\u0644\u0645\u062E\u062A\u0628\u0631";
const NAMES = ["Unbroken".repeat(15), URDU, ARABIC, "Projector \u{1F4FD}\uFE0F \u{1F9EA}"];

/** A message key shown in place of its text. */
const RAW_KEY = /\b(?:app|nav|common|errors|fees|inventory)\.[A-Za-z]/;

test.use({
  authUser: buildUser({ permissions: PERMISSIONS }),
  viewport: { width: 375, height: 812 },
});

test.describe("names that are hard to lay out", () => {
  test("the asset list shows them and fits the phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    assetsPage,
  }) => {
    const assets = NAMES.map((name, index) =>
      buildAsset({ name, asset_tag: `AST-0000${String(index + 1)}`, campus_id: CAMPUS.id }),
    );
    mockApi.use(schoolOrganizationModule({ campuses: [CAMPUS] }));
    mockApi.use(inventorySetupModule(), inventoryAssetsModule({ assets }));
    await assetsPage.goto();

    for (const { name, asset_tag: tag } of assets) {
      await expect(assetsPage.row(tag)).toContainText(name);
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test("the stock list shows them and fits the phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockPage,
  }) => {
    const items = NAMES.map((name, index) =>
      buildStockItem({ name, sku: `SKU-${String(index + 1)}`, campus_id: CAMPUS.id }),
    );
    mockApi.use(schoolOrganizationModule({ campuses: [CAMPUS] }));
    mockApi.use(inventorySetupModule(), inventoryStockModule({ items }));
    await stockPage.goto();

    for (const { name, sku } of items) {
      await expect(stockPage.row(sku)).toContainText(name);
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test("the order list shows them and fits the phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const orders = NAMES.map((name, index) =>
      buildPurchaseOrder({ supplier_name: name, po_no: `PO-2026-0000${String(index + 1)}` }),
    );
    mockApi.use(schoolOrganizationModule({ campuses: [CAMPUS] }));
    mockApi.use(inventorySetupModule(), inventoryPurchasingModule({ orders }));
    await purchaseOrdersPage.goto();

    for (const { supplier_name: name, po_no: number } of orders) {
      await expect(purchaseOrdersPage.listRow(number)).toContainText(name);
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("in Urdu", () => {
  test("the main lists and a form read right to left, are translated and fit the phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
  }) => {
    const asset = buildAsset({ campus_id: CAMPUS.id });
    const stock = buildStockItem({ campus_id: CAMPUS.id });
    const request = buildStockRequest({ campus_id: CAMPUS.id });
    const order = buildPurchaseOrder({ campus_id: CAMPUS.id });
    const supplier = buildSupplier();
    mockApi.use(
      schoolOrganizationModule({ campuses: [CAMPUS] }),
      inventorySetupModule({ suppliers: [supplier] }),
      inventoryAssetsModule({ assets: [asset] }),
      inventoryMaintenanceModule({ records: [buildAssetMaintenance()] }),
      stockRequestsModule({ requests: [request], requester: { id: uuid(), name: "Ayesha Khan" } }),
      inventoryPurchasingModule({ orders: [order] }),
      // After the purchasing stubs, which answer `/stock-items` too.
      inventoryStockModule({ items: [stock] }),
    );
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);

    const lists = [
      { path: "/inventory/maintenance", loaded: "AST-00001" },
      { path: "/inventory/stock", loaded: stock.name },
      { path: "/inventory/requests", loaded: request.requested_by_staff_name },
      { path: "/inventory/purchase-orders", loaded: order.po_no },
      { path: "/inventory/suppliers", loaded: supplier.name },
      // Last: the form opens from it.
      { path: "/inventory/assets", loaded: asset.asset_tag },
    ];
    for (const { path, loaded } of lists) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("table").getByText(loaded, { exact: true })).toBeVisible();
      await expect(page.locator("body"), path).not.toContainText(RAW_KEY, { useInnerText: true });
      expect(await pageOverflow(page), `${path} is wider than the phone`).toBeLessThanOrEqual(0);
    }

    // "New asset", from `messages/ur.json`.
    const newAsset = "\u0646\u06CC\u0627 \u0627\u062B\u0627\u062B\u06C1";
    await page.getByRole("button", { name: newAsset, exact: true }).click();
    const form = page.getByRole("dialog", { name: newAsset, exact: true });
    await expect(form.getByRole("textbox").first()).toBeVisible();
    await expect(form).toHaveCSS("direction", "rtl");
    await expect(form).not.toContainText(RAW_KEY, { useInnerText: true });
    expect(await dialogOverflow(form)).toBeLessThanOrEqual(0);
  });
});
