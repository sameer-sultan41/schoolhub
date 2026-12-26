import type { PermissionKey } from "@schoolhub/types";

import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, uuid } from "@/data/factories";
import {
  authModule,
  buildCampus,
  buildStockCatalogItem,
  buildStockRequest,
  emptyStockRequestCalls,
  inventorySetupModule,
  schoolOrganizationModule,
  stockRequestsModule,
} from "@/mocks";

/**
 * A stock request from asking to handing over, by its two people, against a stubbed API that
 * remembers what it was told. Who may see or issue which request is the API's own suite's job
 * (`apps/api/apps/inventory_assets/stock_requests/`).
 */

const CAMPUS = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const REQUESTER = { id: uuid(), name: "Ayesha Khan" };
const CHALK = buildStockCatalogItem({ campus_id: CAMPUS.id });
const MARKER = buildStockCatalogItem({ name: "Marker", unit: "piece", campus_id: CAMPUS.id });

const EVERY_STAFF: PermissionKey[] = [
  "school.campus.view",
  "inventory.stock-request.view",
  "inventory.stock-request.create",
];
const TEACHER = buildUser({ full_name: REQUESTER.name, permissions: EVERY_STAFF });
const KEEPER = buildUser({
  id: uuid(),
  full_name: "Store Keeper",
  permissions: [...EVERY_STAFF, "inventory.stock-request.fulfil", "inventory.setting.view"],
});

test.describe("stock requests", () => {
  test.use({ authUser: TEACHER });

  test("a teacher asks, the store issues part, and the teacher sees how far it is", async ({
    mockApi,
    signedIn: _signedIn,
    stockRequestsPage,
  }) => {
    const received = emptyStockRequestCalls();
    mockApi.use(
      // An `assigned` role reads no campuses; the request form has its own list.
      schoolOrganizationModule({ campuses: [] }),
      inventorySetupModule(),
      stockRequestsModule({
        catalog: [CHALK, MARKER],
        campuses: [CAMPUS],
        requester: REQUESTER,
        requests: [buildStockRequest({ purpose: "Someone else's" })],
        received,
      }),
    );

    await stockRequestsPage.goto({ path: stockRequestsPage.minePath });
    await stockRequestsPage.newRequestButton.click();
    await expect(stockRequestsPage.campusSelect).toHaveText("Main Campus");
    await stockRequestsPage.openItems();
    // The name and the unit, and nothing about what is in stock.
    await expect(stockRequestsPage.offeredItem("Chalk")).toHaveText(/^Chalk\s*box$/);
    await stockRequestsPage.offeredItem("Chalk").click();
    const form = stockRequestsPage.formDialog;
    await form.getByRole("textbox", { name: "Chalk (box)", exact: true }).fill("10");
    await form.getByRole("textbox", { name: "What it is for", exact: true }).fill("Term start");
    await form.getByRole("button", { name: "Send request", exact: true }).click();

    await expect(form).toHaveCount(0);
    await expect(stockRequestsPage.row("Chalk")).toContainText("Waiting for approval");
    // The other person's request has no items, so only its campus would show.
    await expect(stockRequestsPage.row("Main Campus")).toHaveCount(1);
    expect(received.creates).toEqual([
      {
        campus_id: CAMPUS.id,
        needed_by: null,
        purpose: "Term start",
        items: [{ item_id: CHALK.id, quantity: "10" }],
      },
    ]);

    mockApi.use(authModule({ user: KEEPER }));
    await stockRequestsPage.goto();
    await expect(stockRequestsPage.row("Main Campus")).toHaveCount(2);
    await stockRequestsPage.issueButton(REQUESTER.name).click();
    const issue = stockRequestsPage.issueDialog(REQUESTER.name);
    const quantity = issue.getByRole("textbox", { name: "Chalk", exact: true });
    await expect(quantity).toHaveValue("10");
    await quantity.fill("4");
    await issue.getByRole("button", { name: "Issue", exact: true }).click();

    await expect(issue).toHaveCount(0);
    await expect(stockRequestsPage.row("Chalk")).toContainText("Partly issued");
    expect(received.issues).toEqual([
      { updated_at: "2026-01-02T09:00:00Z", items: [{ item_id: CHALK.id, quantity: "4" }] },
    ]);
    // The next part starts from what is still owed.
    await stockRequestsPage.issueButton(REQUESTER.name).click();
    await expect(quantity).toHaveValue("6");
    await quantity.fill("1");
    await issue.getByRole("button", { name: "Issue", exact: true }).click();
    // It named the version the first part made, or it would have been refused.
    await expect(issue).toHaveCount(0);
    await stockRequestsPage.issueButton(REQUESTER.name).click();
    await expect(quantity).toHaveValue("5");

    mockApi.use(authModule({ user: TEACHER }));
    await stockRequestsPage.goto({ path: stockRequestsPage.minePath });
    await expect(stockRequestsPage.row("Chalk")).toContainText("Partly issued");
    await expect(stockRequestsPage.issueButton(REQUESTER.name)).toHaveCount(0);
  });
});
