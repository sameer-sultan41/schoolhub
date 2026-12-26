import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildAsset,
  buildCampus,
  buildStaff,
  emptyInventoryAssetRequests,
  inventoryAssetsModule,
  jobsModule,
  schoolOrganizationModule,
  staffModule,
} from "@/mocks";

/**
 * The asset register and an asset's custody, against a stubbed API that remembers what it was
 * told, so each step is read back from the step before it.
 *
 * What this proves is the dashboard's half. The custody rules, the permissions and the label PDF
 * are the API's own suite's job (`apps/api/apps/inventory_assets/`).
 */

const CAMPUS = buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" });
const TEACHER = { id: uuid(), first_name: "Ayesha", last_name: "Khan" };
const TEACHER_NAME = "Ayesha Khan";

const organization = () => schoolOrganizationModule({ campuses: [CAMPUS] });
const teachers = () => staffModule({ staff: [buildStaff(TEACHER)] });

test.describe("asset register", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "school.campus.view",
        "school.settings.view",
        "inventory.asset.view",
        "inventory.asset.create",
        "inventory.asset.update",
        "inventory.asset.assign",
        "inventory.asset.dispose",
      ],
    }),
  });

  test("a new asset is assigned, comes back in a worse condition and is disposed of", async ({
    mockApi,
    signedIn: _signedIn,
    assetsPage,
    assetPage,
  }) => {
    const received = emptyInventoryAssetRequests();
    mockApi.use(organization());
    mockApi.use(teachers());
    mockApi.use(inventoryAssetsModule({ holders: { [TEACHER.id]: TEACHER_NAME }, received }));
    await assetsPage.goto();

    await assetsPage.newAssetButton.click();
    await assetsPage.field("Name").fill("Dell Latitude");
    await assetsPage.field("Serial number").fill("SN-100");
    await assetsPage.chooseCampus("Main Campus");
    await assetsPage.saveButton.click();
    await expect(assetsPage.formDialog).toHaveCount(0);
    await expect(assetsPage.row("Dell Latitude")).toContainText("In store");
    expect(received.creates).toEqual([
      expect.objectContaining({ asset_tag: "", name: "Dell Latitude", campus_id: CAMPUS.id }),
    ]);

    await assetsPage.assetLink("AST-00001").click();
    await assetPage.action("Assign").click();
    await assetPage.chooseStaff("Assign AST-00001", TEACHER_NAME);
    await assetPage.dialog("Assign AST-00001").getByLabel("Assigned on").fill("2026-01-10");
    await assetPage.dialogButton("Assign AST-00001", "Assign").click();

    await expect(assetPage.custodyRow(TEACHER_NAME)).toContainText("Held now");
    await expect(assetPage.fact(TEACHER_NAME)).toBeVisible();
    await expect(assetPage.action("Assign")).toHaveCount(0);
    await expect(assetPage.action("Dispose")).toHaveCount(0);
    expect(received.assigns).toEqual([
      { staff_id: TEACHER.id, assigned_on: "2026-01-10", due_back_on: null },
    ]);

    await assetPage.action("Return").click();
    await assetPage.dialog("Return AST-00001").getByLabel("Returned on").fill("2026-02-10");
    await assetPage.chooseCondition("Return AST-00001", "Poor");
    await assetPage.dialogButton("Return AST-00001", "Return").click();

    await expect(assetPage.custodyRow(TEACHER_NAME)).toContainText("Poor");
    await expect(assetPage.fact("Poor")).toBeVisible();
    await expect(assetPage.action("Return")).toHaveCount(0);
    expect(received.returns).toEqual([{ returned_on: "2026-02-10", condition: "poor" }]);

    await assetPage.action("Dispose").click();
    const dispose = "Dispose of AST-00001?";
    await assetPage.dialog(dispose).getByRole("textbox", { name: "Reason" }).fill("Beyond repair");
    await assetPage.dialogButton(dispose, "Dispose").click();

    await expect(assetPage.dialog(dispose)).toHaveCount(0);
    await expect(assetPage.fact("Beyond repair")).toBeVisible();
    await expect(assetPage.action("Assign")).toHaveCount(0);
    await expect(assetPage.action("Dispose")).toHaveCount(0);
    expect(received.disposals).toEqual([{ outcome: "disposed", reason: "Beyond repair" }]);
  });

  test("a refused bulk assignment names the asset, assigns none and keeps the ticks", async ({
    mockApi,
    signedIn: _signedIn,
    assetsPage,
    assetPage,
  }) => {
    const received = emptyInventoryAssetRequests();
    const laptop = buildAsset({ campus_id: CAMPUS.id });
    const projector = buildAsset({
      asset_tag: "AST-00002",
      name: "Projector",
      campus_id: CAMPUS.id,
      status: "under_maintenance",
    });
    mockApi.use(organization());
    mockApi.use(teachers());
    mockApi.use(inventoryAssetsModule({ assets: [laptop, projector], received }));
    await assetsPage.goto();

    await assetsPage.selectRow("AST-00001").check();
    await assetsPage.selectRow("AST-00002").check();
    await assetsPage.bulkButton("Assign", 2).click();
    await assetPage.chooseStaff("Assign 2 assets", TEACHER_NAME);
    await assetPage.dialog("Assign 2 assets").getByLabel("Assigned on").fill("2026-01-10");
    await assetPage.dialogButton("Assign 2 assets", "Assign").click();

    await expect(assetPage.dialog("Assign 2 assets")).toContainText(
      "AST-00002 is under maintenance. Only an asset in store is assigned.",
    );
    expect(received.bulkAssigns).toEqual([
      expect.objectContaining({
        asset_ids: [laptop.id, projector.id],
        staff_id: TEACHER.id,
      }),
    ]);
    await assetPage.dialogButton("Assign 2 assets", "Cancel").click();
    await expect(assetsPage.selectionCount(2)).toBeVisible();
    await expect(assetsPage.row("AST-00001")).toContainText("In store");
  });

  test("printing labels waits for the job and downloads the sheet", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    assetsPage,
  }) => {
    const received = emptyInventoryAssetRequests();
    const labelJobId = uuid();
    const labelSheetUrl = "https://storage.test/asset-labels.pdf";
    const laptop = buildAsset({ campus_id: CAMPUS.id });
    const projector = buildAsset({ asset_tag: "AST-00002", campus_id: CAMPUS.id });
    mockApi.use(organization());
    mockApi.use(
      jobsModule({
        jobs: {
          [labelJobId]: [
            { status: "running", progress: 40 },
            {
              status: "succeeded",
              progress: 100,
              result: { result_file_id: uuid(), count: 2, skipped: 0 },
            },
          ],
        },
      }),
    );
    mockApi.use(
      inventoryAssetsModule({ assets: [laptop, projector], labelJobId, labelSheetUrl, received }),
    );
    // Real storage signs the link as an attachment, which is what makes the browser download it.
    await page.route(labelSheetUrl, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: { "content-disposition": 'attachment; filename="asset-labels.pdf"' },
        body: "%PDF-1.4\n",
      }),
    );
    await assetsPage.goto();
    await assetsPage.selectRow("AST-00001").check();
    await assetsPage.selectRow("AST-00002").check();

    const downloadPromise = page.waitForEvent("download");
    await assetsPage.bulkButton("Print labels", 2).click();
    await expect(page.getByRole("button", { name: "Printing labels: 40%" })).toBeVisible();
    const download = await downloadPromise;

    expect(download.url()).toBe(labelSheetUrl);
    expect(received.labelPrints).toEqual([{ asset_ids: [laptop.id, projector.id] }]);
  });

  test("neither asset screen scrolls sideways on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    assetsPage,
    assetPage,
  }) => {
    const laptop = buildAsset({ campus_id: CAMPUS.id, serial_no: "" });
    mockApi.use(organization());
    mockApi.use(inventoryAssetsModule({ assets: [laptop] }));
    await page.setViewportSize({ width: 375, height: 812 });

    const screens = [
      { path: assetsPage.path, loaded: assetsPage.assetLink("AST-00001") },
      { path: `${assetPage.path}/${laptop.id}`, loaded: assetPage.action("Dispose") },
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
