import type { PermissionKey } from "@schoolhub/types";

import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, uuid } from "@/data/factories";
import {
  authModule,
  buildCampus,
  buildCountedStock,
  emptyStockAuditCalls,
  inventorySetupModule,
  schoolOrganizationModule,
  inventoryStockAuditsModule,
} from "@/mocks";

/**
 * A stock count on a phone, from the first item to the approved difference, against a stubbed API
 * that remembers what it was told. That a balance moves once, and only by someone else's approval,
 * is the API's own suite's job (`apps/api/apps/inventory_assets/stock_audits/`).
 */

const CAMPUS = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const CHALK = buildCountedStock();
const MARKER = buildCountedStock({
  name: "Whiteboard marker, permanent, assorted colors",
  unit: "piece",
  sku: "MRK-1",
  balance: "8.00",
});
const PAPER = buildCountedStock({ name: "Paper", unit: "ream", sku: "PPR-1", balance: "3.00" });

const VIEW: PermissionKey[] = [
  "school.campus.view",
  "inventory.asset-category.view",
  "inventory.stock-audit.view",
  "inventory.stock-adjustment.view",
];
const KEEPER = buildUser({
  id: uuid(),
  full_name: "Store Keeper",
  permissions: [...VIEW, "inventory.stock-audit.create", "inventory.stock-audit.update"],
});
const ADMIN = buildUser({
  id: uuid(),
  permissions: [...VIEW, "inventory.stock-adjustment.approve"],
});

test.describe("stock counts", () => {
  test.use({ authUser: KEEPER, viewport: { width: 375, height: 812 } });

  test("a keeper counts on a phone and closes, and an admin approves the difference", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockCountsPage,
    stockAdjustmentsPage,
  }) => {
    const received = emptyStockAuditCalls();
    const session = { userId: KEEPER.id };
    mockApi.use(
      schoolOrganizationModule({ campuses: [CAMPUS] }),
      inventorySetupModule(),
      inventoryStockAuditsModule({
        stock: [CHALK, MARKER, PAPER],
        campuses: [CAMPUS],
        session,
        received,
      }),
    );

    await stockCountsPage.goto();
    await stockCountsPage.start("Main Campus");
    await expect(stockCountsPage.item("Chalk")).toContainText("Not counted");
    expect(received.starts).toEqual([{ campus_id: CAMPUS.id, asset_category_id: null }]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "the count sheet is wider than the phone").toBeLessThanOrEqual(0);

    await expect(stockCountsPage.count("Chalk")).toHaveAttribute("inputmode", "decimal");
    await stockCountsPage.count("Chalk").fill("18");
    await stockCountsPage.count("Whiteboard marker").fill("8");
    await expect(stockCountsPage.item("Chalk")).not.toContainText("Expected");
    await expect(stockCountsPage.button("Close count")).toBeDisabled();
    await stockCountsPage.button("Save counts").click();

    await expect(stockCountsPage.item("Chalk")).toContainText("Expected 20 box");
    await expect(stockCountsPage.item("Paper")).toContainText("Not counted");
    expect(received.counts).toEqual([
      {
        items: [
          { stock_item_id: CHALK.id, counted_quantity: "18" },
          { stock_item_id: MARKER.id, counted_quantity: "8" },
        ],
      },
    ]);

    await stockCountsPage.button("Close count").click();
    await expect(stockCountsPage.closeDialog).toContainText("1 item has not been counted");
    await stockCountsPage.closeDialog.getByRole("button", { name: "Close count" }).click();
    await page.getByRole("link", { name: "See its adjustments", exact: true }).click();

    // Only the difference, and not for the person who counted it to approve.
    await expect(stockAdjustmentsPage.row("Waiting for approval")).toHaveCount(1);
    await expect(stockAdjustmentsPage.open("View", "Chalk")).toBeVisible();
    await expect(stockAdjustmentsPage.open("Review", "Chalk")).toHaveCount(0);

    session.userId = ADMIN.id;
    mockApi.use(authModule({ user: ADMIN }));
    await stockAdjustmentsPage.goto();
    await stockAdjustmentsPage.open("Review", "Chalk").click();
    const review = stockAdjustmentsPage.dialog("Chalk");
    await expect(review.getByRole("definition").getByText("18 box", { exact: true })).toBeVisible();
    await review.getByRole("button", { name: "Approve", exact: true }).click();

    await expect(review).toHaveCount(0);
    await expect(stockAdjustmentsPage.row("Chalk")).toContainText("Approved");
    await expect(stockAdjustmentsPage.open("Review", "Chalk")).toHaveCount(0);
  });

  test("a count typed and not saved is still there after Back", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockCountsPage,
  }) => {
    mockApi.use(
      schoolOrganizationModule({ campuses: [CAMPUS] }),
      inventorySetupModule(),
      inventoryStockAuditsModule({
        stock: [CHALK],
        campuses: [CAMPUS],
        session: { userId: KEEPER.id },
        received: emptyStockAuditCalls(),
      }),
    );
    await stockCountsPage.goto();
    await stockCountsPage.start("Main Campus");
    await stockCountsPage.count("Chalk").fill("18");
    await page.goBack();
    await expect(stockCountsPage.count("Chalk")).toHaveCount(0);
    await page.goForward();

    await expect(stockCountsPage.count("Chalk")).toHaveValue("18");
    await expect(page.getByText("The counts you had not saved are back.")).toBeVisible();
  });
});
