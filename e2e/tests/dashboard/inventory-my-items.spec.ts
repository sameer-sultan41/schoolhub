import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildAssetMaintenance,
  buildFeeExpenseCategory,
  buildInventorySettings,
  buildMyAsset,
  emptyInventoryMaintenanceRequests,
  feesSpendModule,
  inventoryForbiddenModule,
  inventoryMaintenanceModule,
  inventorySetupModule,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * A teacher's own items and the store keeper's maintenance, against a stubbed API that remembers
 * what it was told, so each step is read back from the step before it.
 *
 * What this proves is the dashboard's half. Who holds what, which steps a record allows and the
 * expense in finance are the API's own suite's job (`apps/api/apps/inventory_assets/`).
 */

const TAG = "AST-00001";
const KEEPER_PERMISSIONS: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.settings.view",
  "inventory.maintenance.view",
  "inventory.maintenance.update",
  "inventory.setting.view",
];
const NO_PERMISSION = "You do not have permission to do that.";

test.describe("a teacher's items", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "inventory.custody.view",
        "inventory.custody.report-fault",
        "inventory.stock-request.view",
        "inventory.stock-request.create",
      ],
    }),
  });

  test("a reported fault shows the item in repair, and cannot be reported twice", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    myItemsPage,
  }) => {
    const received = emptyInventoryMaintenanceRequests();
    mockApi.use(
      inventoryMaintenanceModule({
        myAssets: [
          buildMyAsset({ asset_tag: TAG }),
          buildMyAsset({ asset_tag: "AST-00002", asset_name: "Projector" }),
        ],
        received,
      }),
    );
    await myItemsPage.goto();

    await myItemsPage.reportButton(TAG).click();
    const dialog = myItemsPage.reportDialog(TAG);
    await dialog.getByRole("textbox", { name: "What is wrong?" }).fill("It does not turn on");
    await dialog.getByRole("button", { name: "Send report", exact: true }).click();

    await expect(page.getByText(`Fault on ${TAG} reported.`)).toBeVisible();
    await expect(myItemsPage.item(TAG)).toContainText("In repair");
    await expect(myItemsPage.reportButton(TAG)).toHaveCount(0);
    await expect(myItemsPage.reportButton("AST-00002")).toBeVisible();
    expect(received.faults).toEqual([{ description: "It does not turn on" }]);
  });

  test("Inventory holds My items and My requests, and the closed URLs say why", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    dashboardPage,
    myItemsPage,
  }) => {
    mockApi.use(inventoryMaintenanceModule());
    // Registered last, so its refusals answer the maintenance list too.
    mockApi.use(inventoryForbiddenModule());
    await page.goto("/inventory");

    await expect(page).toHaveURL(/\/inventory\/my-items$/);
    await expect(page.getByText("You hold no items", { exact: true })).toBeVisible();
    await expect(myItemsPage.sectionTabs).toHaveText(["My items", "My requests"]);
    await expect(dashboardPage.navGroup("Inventory")).toBeVisible();

    // Not `requests`: the API answers it with the teacher's own requests.
    for (const section of [
      "assets",
      "maintenance",
      "stock",
      "adjustments",
      "stock-counts",
      "suppliers",
      "categories",
      "settings",
    ]) {
      await page.goto(`/inventory/${section}`);
      await expect(page.getByText(NO_PERMISSION), `/inventory/${section}`).toBeVisible();
    }
  });

  test("My items does not scroll sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    myItemsPage,
  }) => {
    mockApi.use(inventoryMaintenanceModule({ myAssets: [buildMyAsset({ asset_tag: TAG })] }));
    await page.setViewportSize({ width: 375, height: 812 });
    await myItemsPage.goto();

    await expect(myItemsPage.reportButton(TAG)).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("a store keeper's maintenance", () => {
  test.use({
    authUser: buildUser({
      permissions: [...KEEPER_PERMISSIONS, "fees.expense.view"],
    }),
  });

  test("a reported fault is started, then completed with a cost that finance gets", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    maintenancePage,
  }) => {
    const received = emptyInventoryMaintenanceRequests();
    const category = buildFeeExpenseCategory({ name: "Repairs", code: "5100" });
    mockApi.use(schoolOrganizationModule());
    mockApi.use(inventorySetupModule());
    mockApi.use(feesSpendModule({ categories: [category] }));
    mockApi.use(inventoryMaintenanceModule({ records: [buildAssetMaintenance()], received }));
    await maintenancePage.goto();

    await maintenancePage.recordLink(TAG).click();
    await expect(page.getByText("It does not turn on", { exact: true })).toBeVisible();
    await maintenancePage.action("Start").click();
    await maintenancePage.confirmButton("Start").click();
    await expect(page.getByText(`Maintenance of ${TAG} started.`)).toBeVisible();

    await maintenancePage.action("Complete").click();
    const dialog = maintenancePage.completeDialog(TAG);
    const submit = dialog.getByRole("button", { name: "Complete", exact: true });
    await dialog.getByLabel("Done on").fill("2026-02-10");
    await dialog.getByRole("textbox", { name: "Cost", exact: true }).fill("4500");
    // The form asks for a category only once it knows that the school has no default one.
    await expect(maintenancePage.expenseCategory(TAG)).toHaveText("No category");
    await submit.click();
    await expect(dialog).toContainText("Choose a category: a cost needs one");
    expect(received.completions).toEqual([]);

    await maintenancePage.chooseExpenseCategory(TAG, "5100 Repairs");
    await submit.click();
    await expect(page.getByText("The cost was sent to finance.")).toBeVisible();
    await expect(page.getByText("Waiting for finance", { exact: true })).toBeVisible();
    await expect(maintenancePage.action("Complete")).toHaveCount(0);
    await expect(maintenancePage.action("Post expense")).toHaveCount(0);
    expect(received.completions).toEqual([
      { performed_on: "2026-02-10", cost: "4500", expense_category_id: category.id },
    ]);
  });

  test("with finance off the work completes, and the screen says the cost was kept", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    maintenancePage,
  }) => {
    const record = buildAssetMaintenance({ status: "in_progress" });
    mockApi.use(schoolOrganizationModule());
    mockApi.use(inventorySetupModule());
    mockApi.use(inventoryMaintenanceModule({ records: [record], isFinanceOff: true }));
    await maintenancePage.goto({ path: `${maintenancePage.path}/${record.id}` });

    await maintenancePage.action("Complete").click();
    const dialog = maintenancePage.completeDialog(TAG);
    await expect(dialog).toContainText("Fees and finance is off for your school.");
    await dialog.getByLabel("Done on").fill("2026-02-10");
    await dialog.getByRole("textbox", { name: "Cost", exact: true }).fill("4500");
    await dialog.getByRole("button", { name: "Complete", exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText("This cost was kept but has not been sent to finance."),
    ).toBeVisible();

    await maintenancePage.action("Post expense").click();
    await maintenancePage.confirmButton("Post expense").click();
    await expect(maintenancePage.confirmDialog).toContainText(
      "The cost is kept here, and you can send it once finance is on.",
    );
  });

  test("neither maintenance screen scrolls sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    maintenancePage,
  }) => {
    const record = buildAssetMaintenance({ status: "completed", cost: "4500.00" });
    mockApi.use(schoolOrganizationModule());
    mockApi.use(inventorySetupModule());
    mockApi.use(feesSpendModule());
    mockApi.use(inventoryMaintenanceModule({ records: [record] }));
    await page.setViewportSize({ width: 375, height: 812 });

    const screens = [
      { path: maintenancePage.path, loaded: maintenancePage.recordLink(TAG) },
      {
        path: `${maintenancePage.path}/${record.id}`,
        loaded: maintenancePage.action("Post expense"),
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
});

test.describe("a default store keeper, who cannot read finance's categories", () => {
  test.use({ authUser: buildUser({ permissions: KEEPER_PERMISSIONS }) });

  test("completes with a cost, which goes under the school's default category", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    maintenancePage,
  }) => {
    const received = emptyInventoryMaintenanceRequests();
    const record = buildAssetMaintenance({ status: "in_progress" });
    const defaultExpenseCategoryId = uuid();
    const settings = buildInventorySettings({
      default_expense_category_id: defaultExpenseCategoryId,
    });
    mockApi.use(schoolOrganizationModule());
    mockApi.use(inventorySetupModule({ settings }));
    mockApi.use(
      inventoryMaintenanceModule({ records: [record], defaultExpenseCategoryId, received }),
    );
    await maintenancePage.goto({ path: `${maintenancePage.path}/${record.id}` });

    await maintenancePage.action("Complete").click();
    const dialog = maintenancePage.completeDialog(TAG);
    await expect(dialog).toContainText("The default one from the inventory settings is used.");
    await expect(maintenancePage.expenseCategory(TAG)).toHaveCount(0);
    await dialog.getByLabel("Done on").fill("2026-02-10");
    await dialog.getByRole("textbox", { name: "Cost", exact: true }).fill("4500");
    await dialog.getByRole("button", { name: "Complete", exact: true }).click();

    await expect(page.getByText("The cost was sent to finance.")).toBeVisible();
    await expect(page.getByText("Waiting for finance", { exact: true })).toBeVisible();
    expect(received.completions).toEqual([{ performed_on: "2026-02-10", cost: "4500" }]);
  });
});
