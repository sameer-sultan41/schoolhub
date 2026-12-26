import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildCampus,
  buildStaff,
  buildStockItem,
  emptyInventoryStockRequests,
  inventoryStockModule,
  schoolOrganizationModule,
  staffModule,
} from "@/mocks";

/**
 * Stock and its ledger, against a stubbed API that remembers what it was told, so each balance is
 * read back from the movement before it.
 *
 * What this proves is the dashboard's half. The balance rules, the keys and the costing are the
 * API's own suite's job (`apps/api/apps/inventory_assets/`).
 */

const MAIN = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const NORTH = buildCampus({ id: ORG_IDS.northCampus, name: "North Campus" });
const TEACHER = { id: uuid(), first_name: "Ayesha", last_name: "Khan" };
const TEACHER_NAME = "Ayesha Khan";
const ISSUE = "Issue A4 paper";
const TRANSFER = "Transfer A4 paper";

const organization = () => schoolOrganizationModule({ campuses: [MAIN, NORTH] });

test.describe("stock", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "school.campus.view",
        "inventory.stock-item.view",
        "inventory.stock-item.create",
        "inventory.stock-item.update",
        "inventory.stock-movement.view",
        "inventory.stock-movement.create",
      ],
    }),
  });

  test("an item starts with its opening stock, is issued and transferred, and the ledger shows each balance", async ({
    mockApi,
    signedIn: _signedIn,
    stockPage,
    stockItemPage,
  }) => {
    const received = emptyInventoryStockRequests();
    const north = buildStockItem({ campus_id: NORTH.id, current_quantity: "2.00" });
    mockApi.use(organization());
    mockApi.use(staffModule({ staff: [buildStaff(TEACHER)] }));
    mockApi.use(
      inventoryStockModule({
        items: [north],
        staffNames: { [TEACHER.id]: TEACHER_NAME },
        received,
      }),
    );
    await stockPage.goto();

    await stockPage.newItemButton.click();
    await stockPage.field("Name").fill("A4 paper");
    await stockPage.field("SKU").fill("PAP-A4");
    await stockPage.field("Unit").fill("ream");
    await stockPage.chooseCampus("Main Campus");
    await stockPage.field("Reorder level").fill("10");
    await stockPage.field("Opening quantity").fill("40.5");
    await stockPage.field("Opening unit cost").fill("900");
    await stockPage.saveButton.click();
    await expect(stockPage.formDialog).toHaveCount(0);
    await expect(stockPage.row("Main Campus")).toContainText("40.5 ream");
    expect(received.creates).toEqual([
      expect.objectContaining({
        name: "A4 paper",
        campus_id: MAIN.id,
        opening_quantity: "40.5",
        opening_unit_cost: "900",
      }),
    ]);

    await stockPage.row("Main Campus").getByRole("link", { name: "A4 paper" }).click();
    await expect(stockItemPage.ledgerRows).toHaveCount(1);
    await expect(stockItemPage.ledgerRows.first()).toContainText("+40.5");

    await stockItemPage.action("Issue").click();
    await stockItemPage.dialogField(ISSUE, "Quantity").fill("50");
    await stockItemPage.dialogButton(ISSUE, "Issue").click();
    await expect(stockItemPage.dialog(ISSUE)).toContainText("Only 40.5 ream in stock.");
    await stockItemPage.dialogField(ISSUE, "Quantity").fill("5");
    await stockItemPage.chooseStaff(ISSUE, TEACHER_NAME);
    await stockItemPage.dialogField(ISSUE, "Reference").fill("Exam week");
    await stockItemPage.dialogButton(ISSUE, "Issue").click();

    await expect(stockItemPage.dialog(ISSUE)).toHaveCount(0);
    await expect(stockItemPage.fact("35.5 ream")).toBeVisible();
    await expect(stockItemPage.ledgerRows).toHaveCount(2);
    const issued = stockItemPage.ledgerRows.first().getByRole("cell");
    await expect(issued.nth(1)).toHaveText("Issue");
    await expect(issued.nth(2)).toHaveText("-5");
    await expect(issued.nth(3)).toHaveText("35.5");
    await expect(issued.nth(4)).toHaveText(TEACHER_NAME);
    // The quantity above the balance was stopped in the form.
    expect(received.movements).toEqual([
      expect.objectContaining({
        movement_type: "issue_out",
        quantity: "5",
        issued_to_staff_id: TEACHER.id,
        reference: "Exam week",
      }),
    ]);

    await stockItemPage.action("Transfer").click();
    await stockItemPage.chooseTarget(TRANSFER, "North Campus (2 ream there)");
    await stockItemPage.dialogField(TRANSFER, "Quantity").fill("30");
    await stockItemPage.dialogField(TRANSFER, "Reason").fill("Short there");
    await stockItemPage.dialogButton(TRANSFER, "Transfer").click();

    await expect(stockItemPage.dialog(TRANSFER)).toHaveCount(0);
    await expect(stockItemPage.fact("5.5 ream")).toBeVisible();
    const moved = stockItemPage.ledgerRows.first().getByRole("cell");
    await expect(moved.nth(1)).toHaveText("Transfer out");
    await expect(moved.nth(2)).toHaveText("-30");
    await expect(moved.nth(3)).toHaveText("5.5");
    expect(received.transfers).toEqual([
      expect.objectContaining({ to_item_id: north.id, quantity: "30", reason: "Short there" }),
    ]);

    // Below its reorder level now, and the other campus holds what left.
    await stockPage.goto();
    await expect(stockPage.row("Main Campus")).toContainText("Low stock");
    await expect(stockPage.row("North Campus")).toContainText("32 ream");
    await expect(stockPage.row("North Campus")).not.toContainText("Low stock");
  });

  test("the low stock filter survives a reload", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockPage,
  }) => {
    mockApi.use(organization());
    mockApi.use(
      inventoryStockModule({
        items: [
          buildStockItem({ campus_id: MAIN.id, current_quantity: "40.00" }),
          buildStockItem({ name: "Chalk", sku: "", campus_id: MAIN.id, current_quantity: "10.00" }),
        ],
      }),
    );
    await stockPage.goto();
    await expect(stockPage.itemLink("A4 paper")).toBeVisible();

    await stockPage.lowStockFilter.check();
    await expect(stockPage.itemLink("A4 paper")).toHaveCount(0);
    await expect(stockPage.itemLink("Chalk")).toBeVisible();
    await page.reload();

    await expect(stockPage.itemLink("Chalk")).toBeVisible();
    await expect(stockPage.lowStockFilter).toBeChecked();
    await expect(stockPage.itemLink("A4 paper")).toHaveCount(0);
  });

  test("neither stock screen scrolls sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockPage,
    stockItemPage,
  }) => {
    // The longest SKU there can be, without a space to break at, beside both badges.
    const paper = buildStockItem({
      campus_id: MAIN.id,
      current_quantity: "4.00",
      sku: "PAPER".repeat(10),
      status: "inactive",
    });
    mockApi.use(organization());
    mockApi.use(inventoryStockModule({ items: [paper] }));
    await page.setViewportSize({ width: 375, height: 812 });

    const screens = [
      { path: stockPage.path, loaded: stockPage.itemLink("A4 paper") },
      { path: `${stockItemPage.path}/${paper.id}`, loaded: stockItemPage.action("Issue") },
    ];
    for (const { path, loaded } of screens) {
      await page.goto(path);
      await expect(loaded).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} is wider than the phone`).toBeLessThanOrEqual(0);
    }
  });
});
