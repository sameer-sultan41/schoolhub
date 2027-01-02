import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { dialogOverflow } from "@/lib/overflow";
import {
  authModule,
  buildCampus,
  buildPurchaseInvoice,
  buildPurchaseOrder,
  buildPurchaseOrderLine,
  buildSupplier,
  emptyPurchasingRequests,
  inventoryPurchasingModule,
  inventorySetupModule,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * A purchase order from its draft to its bills, against a stubbed API that remembers what it was
 * told, so each step is read back from the step before it.
 *
 * What this proves is the dashboard's half. The life cycle, the approval tiers and the posting of
 * an expense are the API's own suite's job (`apps/api/apps/inventory_assets/`).
 */

const CAMPUS = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const SUPPLIER = buildSupplier();
const stockItem = (name: string, unit: string, overrides = {}) => ({
  id: uuid(),
  name,
  unit,
  campus_id: CAMPUS.id,
  status: "active",
  ...overrides,
});
const PAPER = stockItem("A4 paper", "ream");
const NUMBER = "PO-2026-00001";

const VIEW: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.campus.view",
  "school.settings.view",
  "inventory.purchase-order.view",
  "inventory.stock-item.view",
  "inventory.asset-category.view",
  "inventory.supplier.view",
];
/** Holds the approve key too, which does not let anyone decide on their own order. */
const KEEPER = buildUser({
  permissions: [
    ...VIEW,
    "inventory.purchase-order.approve",
    "inventory.purchase-order.create",
    "inventory.purchase-order.update",
    "inventory.purchase-order.receive",
  ],
});
const OWNER = buildUser({ permissions: [...VIEW, "inventory.purchase-order.approve"] });

const lookups = () => [
  schoolOrganizationModule({ campuses: [CAMPUS] }),
  inventorySetupModule({ suppliers: [SUPPLIER] }),
];

/** Eight of ten reams received: 3,604.00. */
const partlyReceived = () =>
  buildPurchaseOrder({
    campus_id: CAMPUS.id,
    supplier_id: SUPPLIER.id,
    status: "partially_received",
    order_date: "2026-01-12",
    created_by: KEEPER.id,
    lines: [buildPurchaseOrderLine({ received_quantity: "8.00" })],
  });

test.describe("purchasing", () => {
  test.use({ authUser: KEEPER });

  test("an order is drafted, approved by another, received in two parts and billed twice", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const received = emptyPurchasingRequests();
    mockApi.use(...lookups());
    mockApi.use(
      inventoryPurchasingModule({
        stockItems: [
          PAPER,
          stockItem("Chalk", "box"),
          stockItem("Old paper", "ream", { status: "inactive" }),
          stockItem("Paper elsewhere", "ream", { campus_id: uuid() }),
        ],
        suppliers: [SUPPLIER],
        campuses: [CAMPUS],
        writerId: KEEPER.id,
        received,
      }),
    );
    await purchaseOrdersPage.goto();

    await purchaseOrdersPage.action("New order").click();
    await purchaseOrdersPage.choose("Supplier", "Paper World");
    await purchaseOrdersPage.choose("Campus", "Main Campus");
    await purchaseOrdersPage.dialogButton("Add stock item").click();
    await purchaseOrdersPage.openStockPicker();
    await expect(purchaseOrdersPage.offeredStockItems).toHaveText([/^A4 paper/, /^Chalk/]);
    await purchaseOrdersPage.searchStockItems("paper");
    await expect(purchaseOrdersPage.offeredStockItems).toHaveText([/^A4 paper/]);
    await purchaseOrdersPage.offeredStockItems.click();
    await purchaseOrdersPage.field("Quantity").fill("10");
    await purchaseOrdersPage.field("Unit price").fill("450.50");
    await expect(purchaseOrdersPage.totals).toContainText("4,505.00");
    await purchaseOrdersPage.dialogButton("Save").click();

    // The saved draft opens on its own page.
    await expect(purchaseOrdersPage.orderHeading(NUMBER)).toBeVisible();
    expect(received.creates).toEqual([
      {
        supplier_id: SUPPLIER.id,
        campus_id: CAMPUS.id,
        expense_category_id: null,
        expected_date: null,
        tax_amount: "0.00",
        notes: "",
        lines: [
          {
            item_type: "stock_item",
            stock_item_id: PAPER.id,
            quantity: "10.00",
            unit_price: "450.50",
          },
        ],
      },
    ]);

    await purchaseOrdersPage.confirmAction("Submit for approval", "Submit");
    await expect(purchaseOrdersPage.text("Waiting for approval")).toBeVisible();
    await expect(purchaseOrdersPage.action("Approve")).toHaveCount(0);

    mockApi.use(authModule({ user: OWNER }));
    await purchaseOrdersPage.goto({ path: purchaseOrdersPage.approvalsPath });
    await purchaseOrdersPage.orderLink(NUMBER).click();
    await purchaseOrdersPage.confirmAction("Approve", "Approve");
    await expect(purchaseOrdersPage.text("Approved")).toBeVisible();

    mockApi.use(authModule({ user: KEEPER }));
    await purchaseOrdersPage.goto();
    await purchaseOrdersPage.orderLink(NUMBER).click();
    await purchaseOrdersPage.markAsOrdered("2026-01-12");

    await purchaseOrdersPage.receive({ receivedOn: "2026-01-20", item: "A4 paper", quantity: "8" });
    await expect(purchaseOrdersPage.text("Partly received")).toBeVisible();
    await expect(purchaseOrdersPage.tableRow("Deliveries", "A4 paper: 8 ream")).toBeVisible();

    // The second delivery starts from what is still owed.
    await purchaseOrdersPage.action("Receive goods").click();
    await expect(purchaseOrdersPage.field("A4 paper")).toHaveValue("2.00");
    await purchaseOrdersPage.dialogButton("Cancel").click();
    await purchaseOrdersPage.receive({ receivedOn: "2026-01-25", item: "A4 paper" });
    await expect(purchaseOrdersPage.tableRow("Deliveries", "A4 paper: 2 ream")).toBeVisible();
    await expect(purchaseOrdersPage.action("Receive goods")).toHaveCount(0);
    expect(received.receipts.map(({ body }) => body)).toEqual([
      expect.objectContaining({
        received_on: "2026-01-20",
        lines: [expect.objectContaining({ quantity: "8.00" })],
      }),
      expect.objectContaining({
        received_on: "2026-01-25",
        lines: [expect.objectContaining({ quantity: "2.00" })],
      }),
    ]);
    const keys = received.receipts.map(({ idempotencyKey }) => idempotencyKey);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(2);

    await purchaseOrdersPage.recordInvoice({ number: "INV-1", date: "2026-01-21", amount: "3604" });
    await expect(purchaseOrdersPage.tableRow("Supplier invoices", "INV-1")).toContainText(
      "Submitted",
    );
    await expect(purchaseOrdersPage.figure("Received, not billed")).toHaveText("901.00");
    await purchaseOrdersPage.recordInvoice({ number: "INV-2", date: "2026-01-26", amount: "901" });
    await expect(purchaseOrdersPage.tableRow("Supplier invoices", "INV-2")).toBeVisible();
    await expect(purchaseOrdersPage.figure("Received, not billed")).toHaveText("0.00");
    expect(received.invoiceCreates).toEqual([
      expect.objectContaining({ invoice_no: "INV-1", amount: "3604.00", variance_note: "" }),
      expect.objectContaining({ invoice_no: "INV-2", amount: "901.00", variance_note: "" }),
    ]);
  });

  test("a delivery whose answer was lost is recorded once when it is sent again", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const received = emptyPurchasingRequests();
    const order = buildPurchaseOrder({
      campus_id: CAMPUS.id,
      supplier_id: SUPPLIER.id,
      status: "ordered",
      order_date: "2026-01-12",
      created_by: KEEPER.id,
    });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order], losesFirstReceipt: true, received }));
    await purchaseOrdersPage.goto({ path: `${purchaseOrdersPage.path}/${order.id}` });

    await purchaseOrdersPage.receive({ receivedOn: "2026-01-20", item: "A4 paper", quantity: "4" });
    await expect(purchaseOrdersPage.dialog).toContainText("may already be recorded");
    await purchaseOrdersPage.dialogButton("Receive").click();

    await expect(purchaseOrdersPage.dialog).toHaveCount(0);
    await expect(purchaseOrdersPage.tableRow("Deliveries", "A4 paper: 4 ream")).toHaveCount(1);
    const [first, second] = received.receipts;
    expect(received.receipts).toHaveLength(2);
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  test("finance's rejection is visible, and the invoice is corrected and sent again", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const received = emptyPurchasingRequests();
    const order = partlyReceived();
    const invoice = buildPurchaseInvoice({
      purchase_order_id: order.id,
      expense_id: uuid(),
      expense_status: "rejected",
    });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order], invoices: [invoice], received }));
    await purchaseOrdersPage.goto({ path: `${purchaseOrdersPage.path}/${order.id}` });

    const row = purchaseOrdersPage.tableRow("Supplier invoices", "INV-1");
    await expect(row).toContainText("Rejected");
    await purchaseOrdersPage.action("Edit INV-1").click();
    await purchaseOrdersPage.field("Net amount").fill("2900");
    await purchaseOrdersPage.dialogButton("Save").click();
    await expect(row).toContainText("2,900.00");
    expect(received.invoiceUpdates).toEqual([{ amount: "2900.00" }]);

    await purchaseOrdersPage.confirmAction("Send INV-1 to finance", "Send to finance");
    await expect(row).toContainText("Submitted");
    await expect(purchaseOrdersPage.action("Send INV-1 to finance")).toHaveCount(0);
  });

  test("a submission no one can approve is refused in full", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const order = buildPurchaseOrder({ campus_id: CAMPUS.id, created_by: KEEPER.id });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order], hasNoApprover: true }));
    await purchaseOrdersPage.goto({ path: `${purchaseOrdersPage.path}/${order.id}` });

    await purchaseOrdersPage.confirmAction("Submit for approval", "Submit");

    await expect(purchaseOrdersPage.question).toContainText(
      "Nobody else can approve this order. Have an administrator name an approver.",
    );
    await expect(purchaseOrdersPage.question).toContainText(
      "Who may approve is set in the approval settings.",
    );
  });

  test("no purchase order screen scrolls sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const order = partlyReceived();
    const invoice = buildPurchaseInvoice({ purchase_order_id: order.id });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order], invoices: [invoice] }));
    await page.setViewportSize({ width: 375, height: 812 });

    const screens = [
      { path: purchaseOrdersPage.path, loaded: purchaseOrdersPage.orderLink(NUMBER) },
      {
        path: purchaseOrdersPage.approvalsPath,
        loaded: purchaseOrdersPage.text("Nothing is waiting for approval"),
      },
      {
        path: `${purchaseOrdersPage.path}/${order.id}`,
        loaded: purchaseOrdersPage.action("Edit INV-1"),
      },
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

  test("the order, receive and invoice forms fit a phone, with a long item name", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const long = stockItem("Unbroken".repeat(15), "piece");
    const order = buildPurchaseOrder({
      campus_id: CAMPUS.id,
      supplier_id: SUPPLIER.id,
      status: "partially_received",
      order_date: "2026-01-12",
      created_by: KEEPER.id,
      lines: [
        buildPurchaseOrderLine({ received_quantity: "8.00" }),
        buildPurchaseOrderLine({ line_no: 2, stock_item_id: long.id, stock_item_name: long.name }),
      ],
    });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order], stockItems: [PAPER, long] }));
    await page.setViewportSize({ width: 375, height: 812 });
    const { dialog } = purchaseOrdersPage;

    await purchaseOrdersPage.goto();
    await purchaseOrdersPage.action("New order").click();
    await purchaseOrdersPage.choose("Supplier", "Paper World");
    await purchaseOrdersPage.choose("Campus", "Main Campus");
    await purchaseOrdersPage.dialogButton("Add stock item").click();
    await purchaseOrdersPage.openStockPicker();
    await purchaseOrdersPage.searchStockItems(long.name);
    await purchaseOrdersPage.offeredStockItems.filter({ hasText: long.name }).click();
    await expect(purchaseOrdersPage.stockPicker).toHaveCount(0);
    await purchaseOrdersPage.dialogButton("Add asset").click();
    await expect(purchaseOrdersPage.totals).toBeVisible();
    expect(await dialogOverflow(dialog), "the order form").toBeLessThanOrEqual(0);
    await purchaseOrdersPage.dialogButton("Cancel").click();
    await expect(dialog).toHaveCount(0);

    await purchaseOrdersPage.goto({ path: `${purchaseOrdersPage.path}/${order.id}` });
    await purchaseOrdersPage.action("Receive goods").click();
    await expect(purchaseOrdersPage.field(long.name)).toHaveValue("10.00");
    expect(await dialogOverflow(dialog), "the receive form").toBeLessThanOrEqual(0);
    await purchaseOrdersPage.dialogButton("Cancel").click();
    await expect(dialog).toHaveCount(0);

    await purchaseOrdersPage.action("Record invoice").click();
    await expect(purchaseOrdersPage.field("Invoice number")).toBeVisible();
    expect(await dialogOverflow(dialog), "the invoice form").toBeLessThanOrEqual(0);
  });
});

test.describe("deciding on an order", () => {
  test.use({ authUser: OWNER });

  test("an approval of an order raised since shows the new total and waits for another yes", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const order = buildPurchaseOrder({
      campus_id: CAMPUS.id,
      status: "pending_approval",
      created_by: KEEPER.id,
      submitted_by: KEEPER.id,
    });
    const seen = order.updated_at;
    const received = emptyPurchasingRequests();
    mockApi.use(...lookups());
    mockApi.use(
      inventoryPurchasingModule({
        orders: [order],
        changedBeforeApproval: { total_amount: "9005.00" },
        received,
      }),
    );
    await purchaseOrdersPage.goto({ path: `${purchaseOrdersPage.path}/${order.id}` });

    await purchaseOrdersPage.confirmAction("Approve", "Approve");
    const { question } = purchaseOrdersPage;
    await expect(question).toContainText("This record changed since you opened it.");
    await expect(question).toContainText("read again and its total is 9,005.00");
    expect(received.approvals).toEqual([{ updated_at: seen }]);

    await question.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(purchaseOrdersPage.text("Approved")).toBeVisible();
    expect(received.approvals).toHaveLength(2);
    expect(received.approvals[1]).not.toEqual({ updated_at: seen });
  });

  test("a rejection sends the order back to draft with its note", async ({
    mockApi,
    signedIn: _signedIn,
    purchaseOrdersPage,
  }) => {
    const order = buildPurchaseOrder({
      campus_id: CAMPUS.id,
      status: "pending_approval",
      created_by: KEEPER.id,
      submitted_by: KEEPER.id,
    });
    mockApi.use(...lookups());
    mockApi.use(inventoryPurchasingModule({ orders: [order] }));
    await purchaseOrdersPage.goto({ path: purchaseOrdersPage.approvalsPath });
    await purchaseOrdersPage.orderLink(NUMBER).click();

    await purchaseOrdersPage.action("Reject").click();
    await purchaseOrdersPage.field("Note").fill("Ask for three quotes");
    await purchaseOrdersPage.dialogButton("Reject").click();

    await expect(purchaseOrdersPage.text("Note: Ask for three quotes")).toBeVisible();
    await expect(purchaseOrdersPage.text("Draft")).toBeVisible();
    await expect(purchaseOrdersPage.action("Approve")).toHaveCount(0);
    await purchaseOrdersPage.goto({ path: purchaseOrdersPage.approvalsPath });
    await expect(purchaseOrdersPage.text("Nothing is waiting for approval")).toBeVisible();
  });
});
